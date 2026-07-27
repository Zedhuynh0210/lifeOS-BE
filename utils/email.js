/**
 * Unified email sender helper using Brevo HTTP API (Port 443).
 * Falls back to console logging if Brevo is not configured in development.
 *
 * @param {Object} options
 * @param {string} options.to - Recipient email address
 * @param {string} options.subject - Email subject line
 * @param {string} options.text - Plain text content (optional)
 * @param {string} options.html - HTML content
 * @returns {Promise<{success: boolean, method: string, loggedToConsole: boolean}>}
 */
const sendEmail = async ({ to, subject, text, html }) => {
  const brevoApiKey = process.env.BREVO_API_KEY;
  const brevoSenderEmail = process.env.BREVO_SENDER_EMAIL;
  const brevoSenderName = process.env.BREVO_SENDER_NAME || 'LifeOS';

  if (brevoApiKey && brevoSenderEmail) {
    try {
      const response = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'accept': 'application/json',
          'api-key': brevoApiKey,
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          sender: {
            name: brevoSenderName,
            email: brevoSenderEmail
          },
          to: [
            {
              email: to
            }
          ],
          subject: subject,
          htmlContent: html,
          textContent: text || undefined
        })
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Brevo API returned status ${response.status}: ${errorText}`);
      }

      const result = await response.json();
      console.log(`[Email]: Sent via Brevo API to ${to}. MessageId: ${result.messageId}`);
      return { success: true, method: 'brevo', loggedToConsole: false };
    } catch (error) {
      console.error(`[Email]: Brevo API failed to send to ${to}:`, error);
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
