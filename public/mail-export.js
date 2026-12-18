"use strict";

// Export a new plain-text MIME copy from the reader. No raw headers, Bcc, HTML,
// attachment bytes, external requests, decrypted DOM content or persistent cache.
window.mailTextCopy = (() => {
  const utf8 = new TextEncoder();
  function base64(value) {
    const bytes = utf8.encode(value);
    const parts = [];
    for (let i = 0; i < bytes.length; i += 8192) {
      parts.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
    }
    return btoa(parts.join(""));
  }

  function subjectWords(value) {
    const words = [];
    let chunk = "";
    for (const char of value.replace(/[\p{Cc}\p{Cf}]/gu, " ")) {
      if (utf8.encode(chunk + char).length > 39) {
        words.push(chunk);
        chunk = "";
      }
      chunk += char;
    }
    words.push(chunk);
    return words.map(part => "=?UTF-8?B?" + base64(part) + "?=").join("\r\n ");
  }

  // Only simple mailbox addresses may become headers. Never interpolate display names.
  function address(value) {
    return typeof value === "string" && value.length <= 254 &&
      /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z0-9-]+$/i.test(value) && !/[\r\n]/.test(value);
  }
  function serialize(message) {
    const date = new Date(message.importedDate || message.receivedAt);
    const headers = [
      "From: " + (address(message.sender) ? message.sender : "archivo@relnets.invalid"),
      "Date: " + (Number.isFinite(date.getTime()) ? date : new Date()).toUTCString().replace("GMT", "+0000"),
      "Subject: " + subjectWords(message.subject)
    ];
    for (const [name, values] of [["To", message.to], ["Cc", message.cc]]) {
      const valid = values.filter(address).slice(0, 50);
      if (valid.length) headers.push(name + ": " + valid.join(",\r\n "));
    }
    headers.push("MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8",
      "Content-Transfer-Encoding: base64", "X-RelNets-Copy: text-only", "");
    const data = base64(message.text.replace(/\r\n?|\n/g, "\r\n"));
    return headers.join("\r\n") + "\r\n" + data.match(/.{1,76}/g).join("\r\n") + "\r\n";
  }

  return message => {
    if (!message.text || message.bodyTruncated) return;
    const content = new Blob([serialize(message)], { type: "message/rfc822" });
    const url = URL.createObjectURL(content);
    const link = document.createElement("a");
    link.href = url;
    link.download = "RelNets-Mail-texto.eml";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  };
})();
