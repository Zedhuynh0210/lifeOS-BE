const nodemailer = require('nodemailer');
const dns = require('dns');

/**
 * Resolves a hostname to its IPv4 address.
 * @param {string} hostname
 * @returns {Promise<string>}
 */
const resolveHostToIpv4 = (hostname) => {
  return new Promise((resolve, reject) => {
    dns.lookup(hostname, { family: 4 }, (err, address) => {
      if (err) reject(err);
      else resolve(address);
    });
  });
};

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
    try {
      // Resolve host to IPv4 to prevent ENETUNREACH errors on IPv6-unsupported networks (like Render)
      const resolvedIp = await resolveHostToIpv4('smtp.gmail.com');

      const transporter = nodemailer.createTransport({
        host: resolvedIp,
        port: 587,
        secure: false, // true for port 465, false for port 587 (STARTTLS)
        auth: {
          user: emailUser,
          pass: emailPass,
        },
        tls: {
          servername: 'smtp.gmail.com'
        },
        connectionTimeout: 5000, // Timeout after 5 seconds of connection inactivity
        greetingTimeout: 5000,   // Timeout after 5 seconds of greeting inactivity
      });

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
