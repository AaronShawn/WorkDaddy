'use strict';

/**
 * Cross-platform native OS Save-As dialog for WorkDaddy exports.
 * Mirrors scripts/wallpaper-rotation.js conventions (WinForms STA / osascript / zenity).
 * Returns:
 *   - string (chosen absolute path) when user picks a destination
 *   - '' when user cancels the dialog
 * Throws only if the native dialog itself cannot be launched.
 */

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

function psEscape(str) {
  return String(str || '').replace(/'/g, "''");
}

function osascriptEscape(str) {
  return String(str || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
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
  if (platform === 'win32') {
    executable = 'powershell.exe';
    const script = [
      '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
      'Add-Type -AssemblyName System.Windows.Forms',
      '$dlg = New-Object System.Windows.Forms.SaveFileDialog',
      `$dlg.Title = '${psEscape(title)}'`,
      `$dlg.Filter = '${psEscape(fmt.winFilter)}'`,
      `$dlg.DefaultExt = '${psEscape(fmt.ext)}'`,
      `$dlg.FileName = '${psEscape(safeName)}'`,
      `$dlg.InitialDirectory = '${psEscape(startDir)}'`,
      '$dlg.AddExtension = $true',
      '$dlg.OverwritePrompt = $true',
      // Ensure dialog pops above Electron window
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
    execFile(executable, args, { encoding: 'utf8', timeout: 180000, maxBuffer: 65536, windowsHide: true }, (error, stdout) => {
      if (error) {
        if (
          (platform === 'darwin' && /-128/.test(String(error.message || '')))
          || (platform === 'linux' && error.code === 1)
        ) {
          return resolve('');
        }
        return reject(new Error('无法打开另存为窗口：' + String(error.message || error).slice(0, 120)));
      }
      let selected = String(stdout || '').replace(/^\uFEFF/, '').trim();
      if (selected && fmt.ext && !selected.toLowerCase().endsWith('.' + fmt.ext)) {
        selected += '.' + fmt.ext;
      }
      resolve(selected);
    });
  });
}

module.exports = {
  FILTER_MAP,
  sanitizeFileName,
  pickSaveFilePath,
};
