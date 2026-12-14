// Public, anonymous probes. Never print response bodies, headers or redirect targets.
async function probe(path) {
  const response = await fetch(new URL(path, 'https://mail.relnets.com'), {
    redirect: 'manual',
    credentials: 'omit',
    signal: AbortSignal.timeout(10000),
  });
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  let valid = response.status === 200;
  if (path === '/health' && valid && type === 'application/json') {
    const data = await response.json();
    valid = data?.ok === true && data?.service === 'serverless-webmail';
  } else {
    valid = valid && path === '/' && type === 'text/html';
    await response.body?.cancel();
  }
  console.log(path, response.status, valid ? 'OK' : 'unexpected response');
  return valid;
}

const results = await Promise.allSettled(['/', '/health'].map(probe));
for (const [index, result] of results.entries()) {
  if (result.status === 'rejected') {
    console.error(index === 0 ? '/' : '/health', 'request or parsing failed');
  }
  if (result.status !== 'fulfilled' || !result.value) process.exitCode = 1;
}
