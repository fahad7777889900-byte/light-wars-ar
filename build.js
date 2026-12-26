const fs = require('fs');
const path = require('path');
const JavaScriptObfuscator = require('javascript-obfuscator');

const distDir = path.join(__dirname, 'dist');
const distPublic = path.join(distDir, 'public');
const srcDir = path.join(__dirname, 'src');

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distPublic, { recursive: true });

const strongClientOpts = {
  compact: true,
  controlFlowFlattening: true,
  controlFlowFlatteningThreshold: 0.85,
  deadCodeInjection: true,
  deadCodeInjectionThreshold: 0.4,
  debugProtection: true,
  debugProtectionInterval: 2000,
  disableConsoleOutput: true,
  identifierNamesGenerator: 'hexadecimal',
  renameGlobals: false,
  rotateStringArray: true,
  selfDefending: true,
  splitStrings: true,
  splitStringsChunkLength: 6,
  stringArray: true,
  stringArrayEncoding: ['rc4'],
  stringArrayThreshold: 0.85,
  transformObjectKeys: true,
  unicodeEscapeSequence: false
};

const strongServerOpts = {
  ...strongClientOpts,
  debugProtection: false,
  disableConsoleOutput: false,
  target: 'node'
};

// Copy static assets
for (const file of fs.readdirSync(srcDir)) {
  const srcPath = path.join(srcDir, file);
  const destPath = path.join(distPublic, file);
  if (file === 'app.js' || file === 'sw.js') {
    const code = fs.readFileSync(srcPath, 'utf8');
    const obf = JavaScriptObfuscator.obfuscate(code, strongClientOpts).getObfuscatedCode();
    fs.writeFileSync(destPath, obf, 'utf8');
    console.log(`Obfuscated client file: ${file}`);
  } else {
    fs.copyFileSync(srcPath, destPath);
  }
}

// Obfuscate server.js
const serverCode = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
const obfServer = JavaScriptObfuscator.obfuscate(serverCode, strongServerOpts).getObfuscatedCode();
fs.writeFileSync(path.join(distDir, 'server.js'), obfServer, 'utf8');
console.log('Obfuscated server.js -> dist/server.js');
