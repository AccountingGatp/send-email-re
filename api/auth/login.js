'use strict';

const { beginOAuth, sendJson, handleError } = require('../../lib/server');

module.exports = async function handler(req, res) {
  try {
    if (req.method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed.' });
    await beginOAuth(req, res, 'login');
  } catch (error) {
    return handleError(res, error);
  }
};
