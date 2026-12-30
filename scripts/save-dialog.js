'use strict';

/**
 * Cross-platform native OS Save-As dialog for WorkDaddy exports.
 * Mirrors scripts/wallpaper-rotation.js conventions (WinForms STA / osascript / zenity).
 * Returns:
 *   - string (chosen absolute path) when user picks a destination
 *   - '' when user cancels the dialog
 * Throws only if the native dialog itself cannot be launched.
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');

const FILTER_MAP = Object.freeze({
  html: { label: 'HTML 网页 (*.html)', ext: 'html', winFilter: 'HTML 文件 (*.html)|*.html|所有文件 (*.*)|*.*' },
  pdf: { label: 'PDF 文档 (*.pdf)', ext: 'pdf', winFilter: 'PDF 文档 (*.pdf)|*.pdf|所有文件 (*.*)|*.*' },
  docx: { label: 'Word 文档 (*.docx)', ext: 'docx', winFilter: 'Word 文档 (*.docx)|*.docx|所有文件 (*.*)|*.*' },
  md: { label: 'Markdown 文档 (*.md)', ext: 'md', winFilter: 'Markdown 文件 (*.md)|*.md|所有文件 (*.*)|*.*' },
  json: { label: 'JSON 数据 (*.json)', ext: 'json', winFilter: 'JSON 文件 (*.json)|*.json|所有文件 (*.*)|*.*' },
});

function sanitizeFileName(name, fallbackExt = 'html') {
  const cleaned = String(name || `workdaddy-export.${fallbackExt}`)
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .trim();
  return cleaned || `workdaddy-export.${fallbackExt}`;
}

function osascriptEscape(str) {
  return String(str || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function ensureExtension(selectedPath, ext) {
  const raw = String(selectedPath || '').trim();
  if (!raw || !ext) return { path: raw, modified: false };
  const suffix = '.' + ext;
  if (raw.toLowerCase().endsWith(suffix.toLowerCase())) return { path: raw, modified: false };
  return { path: raw + suffix, modified: true };
}

function pickSaveFilePath({
  defaultName = 'workdaddy-export.html',
  format = 'html',
  title = '选择导出保存位置',
  defaultDir = '',
  platform = process.platform,
} = {}) {
  const fmt = FILTER_MAP[String(format || '').toLowerCase()] || FILTER_MAP.html;
  const safeName = sanitizeFileName(defaultName, fmt.ext);
  const startDir = defaultDir || path.join(os.homedir(), 'Desktop');

  let executable;
  let args;
  let env = process.env;
  if (platform === 'win32') {
    executable = 'powershell.exe';
    // Pass all dynamic values via environment variables so quotes/Unicode in session titles
    // can never break script parsing or execute unexpected PowerShell expressions.
    env = {
      ...process.env,
      WD_DLG_TITLE: String(title || '选择导出保存位置'),
      WD_DLG_FILTER: String(fmt.winFilter || ''),
      WD_DLG_EXT: String(fmt.ext || ''),
      WD_DLG_FILENAME: String(safeName || ''),
      WD_DLG_INITDIR: String(startDir || ''),
    };
    const script = [
      '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
      'Add-Type -AssemblyName System.Windows.Forms',
      '$dlg = New-Object System.Windows.Forms.SaveFileDialog',
      '$dlg.Title = $env:WD_DLG_TITLE',
      '$dlg.Filter = $env:WD_DLG_FILTER',
      '$dlg.DefaultExt = $env:WD_DLG_EXT',
      '$dlg.FileName = $env:WD_DLG_FILENAME',
      '$dlg.InitialDirectory = $env:WD_DLG_INITDIR',
      '$dlg.AddExtension = $true',
      '$dlg.OverwritePrompt = $true',
      '$top = New-Object System.Windows.Forms.Form',
      '$top.TopMost = $true',
      '$top.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen',
      '$top.Width = 0; $top.Height = 0; $top.ShowInTaskbar = $false',
      'try {',
      '  if ($dlg.ShowDialog($top) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Write($dlg.FileName) }',
      '} finally { $top.Dispose(); $dlg.Dispose() }',
    ].join('; ');
    args = ['-NoProfile', '-STA', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
  } else if (platform === 'darwin') {
    executable = '/usr/bin/osascript';
    args = [
      '-e',
      `POSIX path of (choose file name with prompt "${osascriptEscape(title)}" default name "${osascriptEscape(safeName)}")`,
    ];
  } else {
    executable = 'zenity';
    args = [
      '--file-selection',
      '--save',
      '--confirm-overwrite',
      `--title=${title}`,
      `--filename=${path.join(startDir, safeName)}`,
    ];
  }

  return new Promise((resolve, reject) => {
    execFile(executable, args, { encoding: 'utf8', env, timeout: 180000, maxBuffer: 65536, windowsHide: true }, (error, stdout) => {
      if (error) {
        if (
          (platform === 'darwin' && /-128/.test(String(error.message || '')))
          || (platform === 'linux' && error.code === 1)
        ) {
          return resolve('');
        }
        return reject(new Error('无法打开另存为窗口：' + String(error.message || error).slice(0, 120)));
      }
      const rawSelected = String(stdout || '').replace(/^\uFEFF/, '').trim();
      const { path: selected, modified } = ensureExtension(rawSelected, fmt.ext);
      // Guard against silently overwriting an existing file when appending a missing extension
      // bypassed the OS dialog's overwrite confirmation prompt.
      if (selected && modified && fs.existsSync(selected)) {
        return reject(new Error(`目标文件已存在：${path.basename(selected)}。请在文件名中直接包含 .${fmt.ext} 后再保存。`));
      }
      resolve(selected);
    });
  });
}

module.exports = {
  FILTER_MAP,
  sanitizeFileName,
  ensureExtension,
  pickSaveFilePath,
};
