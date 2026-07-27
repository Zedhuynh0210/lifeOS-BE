const { Resend } = require('resend');

/**
 * Unified email sender helper using Resend API (Port 443).
 * Falls back to console logging if Resend is not configured in development.
 *
 * @param {Object} options
 * @param {string} options.to - Recipient email address
 * @param {string} options.subject - Email subject line
 * @param {string} options.text - Plain text content (optional)
 * @param {string} options.html - HTML content
 * @returns {Promise<{success: boolean, method: string, loggedToConsole: boolean}>}
 */
const sendEmail = async ({ to, subject, text, html }) => {
  const resendApiKey = process.env.RESEND_API_KEY;
  // If no custom sender is defined, use the default onboarding address provided by Resend
  const resendSender = process.env.RESEND_SENDER || 'onboarding@resend.dev';

  if (resendApiKey) {
    try {
      const resend = new Resend(resendApiKey);
      const { data, error } = await resend.emails.send({
        from: `LifeOS <${resendSender}>`,
        to: [to],
        subject: subject,
        html: html,
        text: text || undefined
      });

      if (error) {
        throw error;
      }

      console.log(`[Email]: Sent via Resend API to ${to}. MessageId: ${data.id}`);
      return { success: true, method: 'resend', loggedToConsole: false };
    } catch (error) {
      console.error(`[Email]: Resend API failed to send to ${to}:`, error);
      throw error;
    }
  }

  // Fallback to Console (Development)
  console.log('--- [Email DEV Fallback] ---');
  console.log(`To: ${to}`);
  console.log(`Subject: ${subject}`);
  console.log(`Text: ${text}`);
  console.log('----------------------------');
  return { success: true, method: 'console', loggedToConsole: true };
};

module.exports = { sendEmail };
