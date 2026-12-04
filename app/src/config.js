'use strict';

const os = require('node:os');
const pkg = require('../package.json');

function toInt(value, min, max, fallback) {
  const n = Number.parseInt(value, 10);
  if (Number.isNaN(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

// Every setting comes from an environment variable. In Kubernetes they are
// filled from the ConfigMap, the Secret and the downward API.
function loadConfig(env = process.env) {
  return {
    port: toInt(env.PORT, 1, 65535, 3000),
    shopName: env.SHOP_NAME || 'PrintHub',
    shopTagline: env.SHOP_TAGLINE || 'Campus print shop',
    printers: toInt(env.PRINTERS, 1, 9, 3),
    pagesPerMinute: toInt(env.PAGES_PER_MINUTE, 1, 200, 20),
    prices: {
      bw: toInt(env.PRICE_BW, 0, 100, 2),
      color: toInt(env.PRICE_COLOR, 0, 500, 10),
    },
    operatorPin: env.OPERATOR_PIN || '',
    redisUrl: env.REDIS_URL || '',
    version: pkg.version,
    gitSha: (env.GIT_SHA || 'dev').slice(0, 7),
    podName: env.POD_NAME || os.hostname(),
    nodeName: env.NODE_NAME || os.hostname(),
  };
}

module.exports = { loadConfig };
