'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const scriptsDir = path.join(__dirname, '..', 'scripts');

test('all .cmd files use uniform CRLF line endings and pure ASCII rem comments', () => {
  const cmdFiles = fs.readdirSync(scriptsDir).filter(f => f.endsWith('.cmd'));
  assert.ok(cmdFiles.length >= 8);
  for (const f of cmdFiles) {
    const buf = fs.readFileSync(path.join(scriptsDir, f));
    for (let i = 0; i < buf.length; i++) {
      if (buf[i] === 10) assert.equal(buf[i - 1], 13, `${f} has bare LF at byte ${i}`);
    }
    const text = buf.toString('utf8');
    for (const line of text.split('\r\n')) {
      if (/^\s*rem\b/i.test(line)) {
        assert.ok(!/[^\x00-\x7F]/.test(line), `${f} has non-ASCII rem line (cmd.exe GBK parsing risk): ${line}`);
      }
    }
    assert.doesNotMatch(text, /(?:^|\r\n)[ \t]*(?:cd|set)[ \t]+[^\r\n]*[ \t]+rem[ \t]+/i, `${f} has inline rem after cd/set command`);
  }
});

test('user-facing runtime .cmd entry points are 100% pure ASCII bytes', () => {
  const entries = [
    'Start-WorkDaddy.cmd', 'Stop-WorkDaddy.cmd', 'Install-WorkDaddy.cmd', 'Uninstall-WorkDaddy.cmd',
    'launcher.cmd', 'install-win.cmd', 'uninstall-win.cmd',
  ];
  for (const f of entries) {
    const buf = fs.readFileSync(path.join(scriptsDir, f));
    for (const byte of buf) assert.ok(byte < 128, `${f} contains non-ASCII byte ${byte} (mojibake under cmd.exe)`);
  }
});

test('Inno Setup silent installs never block on modal client-selection MsgBox and support /CLIENTPATH', () => {
  const iss = fs.readFileSync(path.join(scriptsDir, 'win', 'workdaddy.iss'), 'utf8');
  const nextBtn = iss.slice(iss.indexOf('function NextButtonClick('), iss.indexOf('function SaveSelectedClient('));
  assert.match(nextBtn, /ValidateClientSelection\(not WizardSilent\)/);
  assert.doesNotMatch(nextBtn, /ValidateClientSelection\(True\)/);

  const closeFn = iss.slice(iss.indexOf('function EnsureWorkBuddyClosed('), iss.indexOf('function ShowElevatedSessionConsent('));
  assert.match(closeFn, /if WizardSilent then[\s\S]*exit;/);
  assert.match(closeFn, /if not WizardSilent then/);

  assert.match(iss, /\{param:CLIENTPATH\|\}/);
  assert.match(iss, /ClientPage\.Values\[0\] := ClientPathParam;/);
});

test('uninstaller rename writes to single-brace AppGuid key and replaces stale .dat on reinstall', () => {
  const iss = fs.readFileSync(path.join(scriptsDir, 'win', 'workdaddy.iss'), 'utf8');
  const block = iss.slice(iss.indexOf('function NormalizedAppGuid('), iss.indexOf('procedure CurStepChanged('));
  assert.ok(block.length > 0, 'uninstaller rename block missing');
  assert.match(block, /Raw := '\{#AppGuid\}'/);
  assert.match(block, /Raw\[I\] <> '\{'/);
  assert.match(block, /UninstallKey := 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\' \+ NormalizedAppGuid\(\) \+ '_is1'/);
  assert.doesNotMatch(block, /Uninstall\\{#AppGuid}_is1/);
  assert.match(block, /if FileExists\(NewDat\) then\s+DeleteFile\(NewDat\);\s+if FileExists\(OldDat\) then\s+RenameFile\(OldDat, NewDat\);/);
});
