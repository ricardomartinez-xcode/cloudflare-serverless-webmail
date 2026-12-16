// Rasterize the local vector at each target size using the existing Chromium dependency.
import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const svg = readFileSync("public/brand/mail.svg").toString("base64");
  const images = await page.evaluate(async source => {
    const logo = new Image();
    logo.src = "data:image/svg+xml;base64," + source;
    await logo.decode();
    return [16,32,48,180].map(size => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      const ctx = canvas.getContext("2d");
      const padding = size === 180 ? 18 : 0;
      if (padding) {
        ctx.fillStyle = "#eff7ff";
        ctx.fillRect(0,0,size,size);
      }
      const height = size-2*padding;
      const width = height*logo.width/logo.height;
      ctx.drawImage(logo,(size-width)/2,padding,width,height);
      return {size,png:canvas.toDataURL().split(",")[1]};
    });
  },svg);
  writeFileSync("public/brand/mail-touch.png",Buffer.from(images.pop().png,"base64"));
  const dir = Buffer.alloc(6+images.length*16);
  dir.writeUInt16LE(1,2);
  dir.writeUInt16LE(images.length,4);
  let offset = dir.length;
  const icons = images.map(({size,png},index) => {
    const bytes = Buffer.from(png,"base64");
    const start = 6+16*index;
    dir[start]=dir[start+1]=size;
    dir.writeUInt16LE(1,start+4);
    dir.writeUInt16LE(32,start+6);
    dir.writeUInt32LE(bytes.length,start+8);
    dir.writeUInt32LE(offset,start+12);
    offset += bytes.length;
    return bytes;
  });
  writeFileSync("public/favicon.ico",Buffer.concat([dir,...icons]));
} finally { await browser.close(); }
