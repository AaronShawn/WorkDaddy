'use strict';

/**
 * Headless Chromium/Edge PDF exporter for WorkDaddy.
 * Zero external npm dependencies: uses installed Edge/Chrome `--print-to-pdf`.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

function findBrowserExecutable() {
  const envBin = process.env.WORKDADDY_PDF_BROWSER || process.env.CHROME_BIN || '';
  if (envBin && fs.existsSync(envBin)) return envBin;

  const candidates = process.platform === 'win32'
    ? [
        path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft\\Edge\\Application\\msedge.exe'),
        path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft\\Edge\\Application\\msedge.exe'),
        path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
        path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google\\Chrome\\Application\\chrome.exe'),
        path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
      ]
    : process.platform === 'darwin'
      ? [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
          '/Applications/Chromium.app/Contents/MacOS/Chromium',
        ]
      : [
          '/usr/bin/google-chrome',
          '/usr/bin/chromium',
          '/usr/bin/chromium-browser',
          '/usr/bin/microsoft-edge',
        ];

  for (const bin of candidates) {
    if (bin && fs.existsSync(bin)) return bin;
  }
  return '';
}

function toFileUrl(filePath) {
  const resolved = path.resolve(filePath).replace(/\\/g, '/');
  return resolved.startsWith('/') ? `file://${encodeURI(resolved)}` : `file:///${encodeURI(resolved)}`;
}

async function renderHtmlToPdfFile(htmlContent, outputPdfPath, options = {}) {
  const browser = options.browserPath || findBrowserExecutable();
  if (!browser) {
    const err = new Error('未检测到 Edge/Chrome，无法直接生成 PDF；可改选 HTML 导出后在浏览器中打印存为 PDF。');
    err.code = 'NO_BROWSER';
    throw err;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-pdf-'));
  const tmpHtml = path.join(tmpDir, 'export.html');
  const tmpPdf = path.join(tmpDir, 'export.pdf');
  const tmpProfile = path.join(tmpDir, 'profile');

  try {
    fs.mkdirSync(tmpProfile, { recursive: true });
    fs.writeFileSync(tmpHtml, htmlContent, 'utf8');
    fs.mkdirSync(path.dirname(outputPdfPath), { recursive: true });

    const args = [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      `--user-data-dir=${tmpProfile}`,
      '--no-pdf-header-footer',
      '--print-to-pdf-no-header',
      `--print-to-pdf=${tmpPdf}`,
      toFileUrl(tmpHtml),
    ];

    await new Promise((resolve, reject) => {
      execFile(browser, args, { timeout: 60000, windowsHide: true }, (error) => {
        if (error) return reject(new Error('PDF 渲染失败：' + String(error.message || error).slice(0, 160)));
        resolve();
      });
    });

    if (!fs.existsSync(tmpPdf)) {
      throw new Error('PDF 文件未成功生成');
    }
    const stat = fs.statSync(tmpPdf);
    if (stat.size < 8) {
      throw new Error('PDF 文件内容为空');
    }
    const fd = fs.openSync(tmpPdf, 'r');
    const head = Buffer.alloc(5);
    try {
      fs.readSync(fd, head, 0, 5, 0);
    } finally {
      fs.closeSync(fd);
    }
    if (head.toString('ascii') !== '%PDF-') {
      throw new Error('生成的 PDF 文件头无效');
    }
    // Replace destination only after verifying the freshly generated temp PDF.
    fs.copyFileSync(tmpPdf, outputPdfPath);
    return { ok: true, file: outputPdfPath, bytes: stat.size, browser };
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch (_) {}
  }
}

module.exports = {
  findBrowserExecutable,
  renderHtmlToPdfFile,
};
