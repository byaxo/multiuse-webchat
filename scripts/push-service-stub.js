'use strict';
// Test preload. Sends requests for real push services to a local stand-in instead.
const http = require('node:http');
const https = require('node:https');
https.request = ({ hostname, path, method, headers }, callback) => http.request({
  host: '127.0.0.1', port: process.env.PUSH_STUB_PORT, path, method, headers: { ...headers, 'x-push-host': hostname },
}, callback);
