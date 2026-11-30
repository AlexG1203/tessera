import { writeFileSync } from "node:fs";
import qrcode from "qrcode-generator";

/**
 * A fake camera for browser tests. Chromium can play a video file instead of a real camera
 * (--use-file-for-fake-video-capture); the simplest format it accepts is Y4M, which is a text header plus raw frames, so no encoder is needed.
 * The file is a few seconds of one ticket QR code, centred on a white background, drawn exactly as the wallet draws it (level L, 4-module quiet zone).
 */
export function writeQrVideo(path: string, value: string, opts: { width?: number; height?: number; frames?: number; fps?: number; blank?: boolean } = {}) {
  const W = opts.width ?? 640, H = opts.height ?? 480, frames = opts.frames ?? 45, fps = opts.fps ?? 15;
  const qr = qrcode(0, "L");
  qr.addData(value, "Byte");
  qr.make();
  const n = qr.getModuleCount(), total = n + 8;
  const scale = Math.max(2, Math.floor((Math.min(W, H) - 20) / total));
  const side = total * scale, ox = Math.floor((W - side) / 2), oy = Math.floor((H - side) / 2);

  // 4:2:0 planar: a luma plane (the picture) then two chroma planes at half size, all neutral grey so the frame is black and white
  const y = Buffer.alloc(W * H, opts.blank ? 235 : 235);
  if (!opts.blank) {
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      if (!qr.isDark(r, c)) continue;
      for (let dy = 0; dy < scale; dy++) {
        const row = oy + (r + 4) * scale + dy;
        y.fill(16, row * W + ox + (c + 4) * scale, row * W + ox + (c + 4) * scale + scale);
      }
    }
  }
  const chroma = Buffer.alloc((W / 2) * (H / 2), 128);
  const frame = Buffer.concat([Buffer.from("FRAME\n"), y, chroma, chroma]);
  const header = Buffer.from(`YUV4MPEG2 W${W} H${H} F${fps}:1 Ip A1:1 C420jpeg\n`);
  writeFileSync(path, Buffer.concat([header, ...Array.from({ length: frames }, () => frame)]));
}
