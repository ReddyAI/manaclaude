const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// The barcode reader of the web build is shipped with it (src/features/passes/codeReader.web.ts).
config.resolver.assetExts.push('wasm');

module.exports = config;
