const nodemailer = require('nodemailer');

/**
 * Unified email sender helper using Gmail SMTP via Nodemailer.
 * Logs to console if Gmail SMTP is not configured.
 *
 * @param {Object} options
 * @param {string} options.to - Recipient email address
 * @param {string} options.subject - Email subject line
 * @param {string} options.text - Plain text content
 * @param {string} options.html - HTML content
 * @returns {Promise<{success: boolean, method: string, loggedToConsole: boolean}>}
 */
const sendEmail = async ({ to, subject, text, html }) => {
  const emailUser = process.env.EMAIL_USER;
  const emailPass = process.env.EMAIL_PASS;

  if (emailUser && emailPass) {
    const transporter = nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      auth: {
        user: emailUser,
        pass: emailPass,
      },
      // Force IPv4 to prevent ENETUNREACH errors on IPv6-unsupported networks (like Render or some ISPs)
      family: 4
    });

    try {
      const info = await transporter.sendMail({
        from: `"LifeOS" <${emailUser}>`,
        to,
        subject,
        text,
        html,
      });
      console.log(`[Email]: Sent via Gmail SMTP to ${to}. MessageId: ${info.messageId}`);
      return { success: true, method: 'smtp', loggedToConsole: false };
    } catch (error) {
      console.error(`[Email]: Gmail SMTP failed to send to ${to}:`, error);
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
