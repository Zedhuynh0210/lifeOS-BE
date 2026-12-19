const crypto = require('crypto');

const PAYOS_BASE_URL = (process.env.PAYOS_API_URL || 'https://api-merchant.payos.vn').replace(/\/+$/, '');

const getPayOSConfig = () => {
  const clientId = (process.env.PAYOS_CLIENT_ID || '').trim();
  const apiKey = (process.env.PAYOS_API_KEY || '').trim();
  const checksumKey = (process.env.PAYOS_CHECKSUM_KEY || '').trim();
  return { clientId, apiKey, checksumKey };
};

const isPayOSConfigured = () => {
  const { clientId, apiKey, checksumKey } = getPayOSConfig();
  return Boolean(clientId && apiKey && checksumKey);
};

const stringifyValue = (value) => {
  if (value === null || value === undefined || value === 'null' || value === 'undefined') {
    return '';
  }
  if (typeof value === 'object') {
    return JSON.stringify(value);
  }
  return String(value);
};

/**
 * Build deterministic sorted key=value&... query string and sign with HMAC-SHA256 (PayOS v2 spec).
 */
const signPayOSData = (data, checksumKey) => {
  const sortedKeys = Object.keys(data).sort();
  const queryStr = sortedKeys
    .map((key) => `${key}=${stringifyValue(data[key])}`)
    .join('&');
  return crypto.createHmac('sha256', checksumKey).update(queryStr).digest('hex');
};

/**
 * Create a PayOS v2 payment link (VietQR + Checkout URL).
 */
const createPayOSPaymentLink = async ({
  orderCode,
  amount,
  description,
  returnUrl,
  cancelUrl,
  buyerName,
  buyerEmail,
  items = [],
  expiredAt
}) => {
  const { clientId, apiKey, checksumKey } = getPayOSConfig();
  if (!clientId || !apiKey || !checksumKey) {
    const err = new Error('PayOS is not configured. Please set PAYOS_CLIENT_ID, PAYOS_API_KEY, and PAYOS_CHECKSUM_KEY.');
    err.status = 503;
    throw err;
  }

  // PayOS requires description <= 25 chars
  const safeDescription = String(description || 'LifeOS Plan').slice(0, 25);

  const signature = signPayOSData(
    {
      amount,
      cancelUrl,
      description: safeDescription,
      orderCode,
      returnUrl
    },
    checksumKey
  );

  const body = {
    orderCode,
    amount,
    description: safeDescription,
    returnUrl,
    cancelUrl,
    signature,
    ...(buyerName ? { buyerName } : {}),
    ...(buyerEmail ? { buyerEmail } : {}),
    ...(items.length > 0 ? { items } : {}),
    ...(expiredAt ? { expiredAt } : {})
  };

  const response = await fetch(`${PAYOS_BASE_URL}/v2/payment-requests`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-client-id': clientId,
      'x-api-key': apiKey
    },
    body: JSON.stringify(body)
  });

  const result = await response.json();
  if (!response.ok || result.code !== '00' || !result.data) {
    const err = new Error(result.desc || 'Failed to create PayOS payment link.');
    err.status = response.status >= 400 ? response.status : 502;
    err.payosResponse = result;
    throw err;
  }

  return result.data; // { paymentLinkId, checkoutUrl, qrCode, status, orderCode, amount, ... }
};

/**
 * Fetch payment link status directly from PayOS (fallback when webhook is delayed).
 */
const getPayOSPaymentInfo = async (orderCode) => {
  const { clientId, apiKey } = getPayOSConfig();
  if (!clientId || !apiKey) return null;

  const response = await fetch(`${PAYOS_BASE_URL}/v2/payment-requests/${orderCode}`, {
    method: 'GET',
    headers: {
      'x-client-id': clientId,
      'x-api-key': apiKey
    }
  });

  const result = await response.json();
  if (!response.ok || result.code !== '00') {
    return null;
  }
  return result.data;
};

/**
 * Cancel a PENDING payment link on PayOS.
 */
const cancelPayOSPaymentLink = async (orderCode, cancellationReason = 'Cancelled by user') => {
  const { clientId, apiKey } = getPayOSConfig();
  if (!clientId || !apiKey) return null;

  const response = await fetch(`${PAYOS_BASE_URL}/v2/payment-requests/${orderCode}/cancel`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-client-id': clientId,
      'x-api-key': apiKey
    },
    body: JSON.stringify({ cancellationReason })
  });

  const result = await response.json();
  return result?.data || null;
};

/**
 * Verify PayOS Webhook HMAC-SHA256 signature.
 */
const verifyPayOSWebhookSignature = (webhookBody) => {
  const { checksumKey } = getPayOSConfig();
  if (!checksumKey) return false;
  if (!webhookBody || !webhookBody.data || !webhookBody.signature) return false;

  const expectedSignature = signPayOSData(webhookBody.data, checksumKey);
  const incomingBuf = Buffer.from(String(webhookBody.signature), 'utf8');
  const expectedBuf = Buffer.from(expectedSignature, 'utf8');

  if (incomingBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(incomingBuf, expectedBuf);
};

module.exports = {
  getPayOSConfig,
  isPayOSConfigured,
  signPayOSData,
  createPayOSPaymentLink,
  getPayOSPaymentInfo,
  cancelPayOSPaymentLink,
  verifyPayOSWebhookSignature
};
