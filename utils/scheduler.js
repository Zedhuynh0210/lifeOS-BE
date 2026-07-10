const cron = require('node-cron');
const User = require('../models/User');
const Task = require('../models/Task');
const Notification = require('../models/Notification');
const Habit = require('../models/Habit');
const HabitLog = require('../models/HabitLog');
const { Resend } = require('resend');

// Core checking, notification creation, and email sending function
const checkAndNotifyDeadlines = async () => {
  try {
    console.log('[Scheduler]: Starting automatic deadline checking job...');
    const now = new Date();
    const threeDaysLater = new Date();
    threeDaysLater.setDate(now.getDate() + 3);

    // Fetch all verified users
    const users = await User.find({ isVerified: true });
    console.log(`[Scheduler]: Found ${users.length} verified users to check.`);

    const apiKey = process.env.RESEND_API_KEY;
    const isResendConfigured = apiKey && apiKey !== 'your_resend_api_key_here';

    for (const user of users) {
      const tasks = await Task.find({
        userId: user._id,
        status: { $ne: 'DONE' },
        deadline: { $ne: null }
      });

      const overdue = [];
      const approaching = [];

      tasks.forEach(task => {
        if (task.deadline < now) {
          overdue.push(task);
        } else if (task.deadline <= threeDaysLater) {
          approaching.push(task);
        }
      });

      const hasOverdue = overdue.length > 0;
      const hasApproaching = approaching.length > 0;

      if (hasOverdue || hasApproaching) {
        // 1. Create database notifications
        const startOfToday = new Date();
        startOfToday.setHours(0, 0, 0, 0);

        const endOfToday = new Date();
        endOfToday.setHours(23, 59, 59, 999);

        // Helper to check and create a notification if it doesn't already exist today
        const createNotificationToday = async (task, type, title, message) => {
          const existing = await Notification.findOne({
            userId: user._id,
            taskId: task._id,
            type: type,
            createdAt: { $gte: startOfToday, $lte: endOfToday }
          });

          if (!existing) {
            const notification = new Notification({
              userId: user._id,
              taskId: task._id,
              type: type,
              title: title,
              message: message,
              isRead: false
            });
            await notification.save();
            console.log(`[Scheduler]: Created DB notification for task "${task.title}" (${type}) for user ${user.email}`);
          }
        };

        for (const t of overdue) {
          await createNotificationToday(
            t,
            'OVERDUE',
            '⚠️ Cảnh báo: Công việc quá hạn',
            `Công việc "${t.title}" đã quá hạn vào ngày ${new Date(t.deadline).toLocaleDateString('vi-VN')}.`
          );
        }

        for (const t of approaching) {
          await createNotificationToday(
            t,
            'APPROACHING',
            '⏰ Nhắc nhở: Công việc sắp hết hạn',
            `Công việc "${t.title}" sắp đến hạn vào ngày ${new Date(t.deadline).toLocaleDateString('vi-VN')}.`
          );
        }

        // 2. Send email notification warning if configured
        if (isResendConfigured) {
          console.log(`[Scheduler]: Sending deadline notification email to ${user.email}...`);

          const overdueHtml = overdue.map(t => `
            <li style="margin-bottom: 10px; color: #d32f2f;">
              <strong>${t.title}</strong> - Hạn chót: ${new Date(t.deadline).toLocaleString('vi-VN')}
              ${t.description ? `<br/><span style="color: #666; font-size: 13px;">${t.description}</span>` : ''}
            </li>
          `).join('');

          const approachingHtml = approaching.map(t => `
            <li style="margin-bottom: 10px; color: #f57c00;">
              <strong>${t.title}</strong> - Hạn chót: ${new Date(t.deadline).toLocaleString('vi-VN')}
              ${t.description ? `<br/><span style="color: #666; font-size: 13px;">${t.description}</span>` : ''}
            </li>
          `).join('');

          const htmlContent = `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e0e0e0; border-radius: 8px;">
              <h2 style="color: #333; text-align: center;">Cảnh báo Deadline Tự Động - LifeOS</h2>
              <p style="font-size: 16px; color: #555;">Xin chào ${user.name || 'bạn'}, hệ thống ghi nhận một số công việc của bạn đã quá hạn hoặc sắp đến hạn chót:</p>
              
              ${hasOverdue ? `
                <h3 style="color: #d32f2f; border-bottom: 2px solid #d32f2f; padding-bottom: 5px;">⚠️ ĐÃ QUÁ HẠN</h3>
                <ul style="padding-left: 20px;">
                  ${overdueHtml}
                </ul>
              ` : ''}

              ${hasApproaching ? `
                <h3 style="color: #f57c00; border-bottom: 2px solid #f57c00; padding-bottom: 5px;">⏳ SẮP HẾT HẠN</h3>
                <ul style="padding-left: 20px;">
                  ${approachingHtml}
                </ul>
              ` : ''}

              <p style="font-size: 14px; color: #777; text-align: center; margin-top: 30px; border-top: 1px solid #eee; padding-top: 15px;">
                Hãy đăng nhập vào LifeOS Dashboard để cập nhật tiến độ công việc của bạn nhé!
              </p>
            </div>
          `;

          const resend = new Resend(apiKey);
          try {
            await resend.emails.send({
              from: 'onboarding@resend.dev',
              to: user.email,
              subject: '[LifeOS] Cảnh Báo Quá Hạn & Sắp Hết Hạn Deadline Tự Động',
              html: htmlContent
            });
            console.log(`[Scheduler]: Sent deadline email notification to ${user.email} successfully.`);
          } catch (sendErr) {
            console.error(`[Scheduler]: Failed to send email to ${user.email}:`, sendErr);
          }
        } else {
          console.log(`[Scheduler]: Resend is not configured. Email notifications skipped for ${user.email}.`);
        }
      }
    }
    console.log('[Scheduler]: Deadline checking job completed.');
  } catch (err) {
    console.error('[Scheduler]: Error in deadline check job:', err);
  }
};

// Checks active DAILY habits for all users and notifies them if they haven't checked in today
const checkAndNotifyUncompletedHabits = async () => {
  try {
    console.log('[Scheduler]: Starting automatic uncompleted habits check...');
    const now = new Date();
    
    // Normalize today's date to 00:00:00 local time
    const todayLocal = new Date(now);
    todayLocal.setHours(0, 0, 0, 0);

    const users = await User.find({ isVerified: true });
    console.log(`[Scheduler]: Found ${users.length} verified users for habit check.`);

    const apiKey = process.env.RESEND_API_KEY;
    const isResendConfigured = apiKey && apiKey !== 'your_resend_api_key_here';

    for (const user of users) {
      // Find all active daily habits for this user
      const dailyHabits = await Habit.find({
        userId: user._id,
        isActive: true,
        frequency: 'DAILY'
      });

      const uncompletedHabitsForUser = [];

      for (const habit of dailyHabits) {
        // Find if they have checked in today
        const log = await HabitLog.findOne({
          habitId: habit._id,
          checkinDate: todayLocal
        });

        if (!log) {
          uncompletedHabitsForUser.push(habit);

          // Check if notification already exists today for this habit
          const startOfToday = new Date();
          startOfToday.setHours(0, 0, 0, 0);
          const endOfToday = new Date();
          endOfToday.setHours(23, 59, 59, 999);

          const existingNotif = await Notification.findOne({
            userId: user._id,
            title: 'Nhắc nhở thói quen hàng ngày',
            message: new RegExp(habit.name),
            createdAt: { $gte: startOfToday, $lte: endOfToday }
          });

          if (!existingNotif) {
            const notification = new Notification({
              userId: user._id,
              title: 'Nhắc nhở thói quen hàng ngày',
              message: `Bạn chưa hoàn thành thói quen "${habit.name}" hôm nay. Hãy thực hiện trước khi ngày kết thúc nhé!`,
              type: 'GENERAL',
              isRead: false
            });
            await notification.save();
            console.log(`[Scheduler]: Created uncompleted habit notification for "${habit.name}" (User: ${user.email})`);
          }
        }
      }

      // If user has uncompleted habits, send email
      if (uncompletedHabitsForUser.length > 0 && isResendConfigured) {
        console.log(`[Scheduler]: Sending uncompleted habits email to ${user.email}...`);

        const habitsHtml = uncompletedHabitsForUser.map(h => `
          <li style="margin-bottom: 10px;">
            <strong>${h.name}</strong> ${h.description ? `- <em>${h.description}</em>` : ''}
          </li>
        `).join('');

        const htmlContent = `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e0e0e0; border-radius: 8px;">
            <h2 style="color: #333; text-align: center;">Nhắc Nhở Thói Quen Hàng Ngày - LifeOS</h2>
            <p style="font-size: 16px; color: #555;">Xin chào ${user.name || 'bạn'}, hệ thống ghi nhận bạn chưa hoàn thành các thói quen hàng ngày sau đây:</p>
            <ul style="padding-left: 20px; color: #d32f2f; font-size: 15px;">
              ${habitsHtml}
            </ul>
            <p style="font-size: 14px; color: #777; text-align: center; margin-top: 30px; border-top: 1px solid #eee; padding-top: 15px;">
              Hãy dành chút thời gian hoàn thành và cập nhật trên LifeOS Dashboard trước khi ngày kết thúc nhé!
            </p>
          </div>
        `;

        const resend = new Resend(apiKey);
        try {
          await resend.emails.send({
            from: 'onboarding@resend.dev',
            to: user.email,
            subject: '[LifeOS] Nhắc Nhở: Thói Quen Chưa Hoàn Thành Hôm Nay',
            html: htmlContent
          });
          console.log(`[Scheduler]: Sent uncompleted habits email to ${user.email} successfully.`);
        } catch (sendErr) {
          console.error(`[Scheduler]: Failed to send habits email to ${user.email}:`, sendErr);
        }
      }
    }
    console.log('[Scheduler]: Uncompleted habits check completed.');
  } catch (err) {
    console.error('[Scheduler]: Error in uncompleted habits check:', err);
  }
};

// Recalculates streaks for all active habits
const recalculateAllHabitStreaks = async () => {
  try {
    console.log('[Scheduler]: Starting automatic habit streak recalculation...');
    const { recalculateStreak } = require('../controllers/habitControllers');

    // Find all active habits
    const habits = await Habit.find({ isActive: true });
    console.log(`[Scheduler]: Found ${habits.length} active habits to recalculate.`);

    const apiKey = process.env.RESEND_API_KEY;
    const isResendConfigured = apiKey && apiKey !== 'your_resend_api_key_here';

    for (const habit of habits) {
      try {
        const oldStreak = habit.currentStreak || 0;
        const updatedHabit = await recalculateStreak(habit._id);

        if (updatedHabit && oldStreak > 0 && updatedHabit.currentStreak === 0) {
          console.log(`[Scheduler]: Streak lost for habit "${habit.name}" (Old streak: ${oldStreak})`);

          // 1. Create a notification in database
          const notification = new Notification({
            userId: habit.userId,
            title: 'Chuỗi thói quen bị ngắt quãng',
            message: `Tiếc quá! Chuỗi liên tục ${oldStreak} ngày của thói quen "${habit.name}" đã bị ngắt quãng. Hãy bắt đầu chuỗi mới hôm nay nhé!`,
            type: 'GENERAL',
            isRead: false
          });
          await notification.save();

          // 2. Send email via Resend if configured
          if (isResendConfigured) {
            const user = await User.findById(habit.userId);
            if (user) {
              console.log(`[Scheduler]: Sending lost streak email to ${user.email} for habit "${habit.name}"...`);

              const htmlContent = `
                <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e0e0e0; border-radius: 8px;">
                  <h2 style="color: #d32f2f; text-align: center;">Chuỗi Thói Quen Bị Ngắt Quãng - LifeOS</h2>
                  <p style="font-size: 16px; color: #555;">Xin chào ${user.name || 'bạn'},</p>
                  <p style="font-size: 15px; color: #333; line-height: 1.6;">
                    Hệ thống ghi nhận chuỗi hoàn thành của thói quen <strong>"${habit.name}"</strong> của bạn đã bị ngắt quãng (trước đó bạn đã duy trì được chuỗi liên tục <strong>${oldStreak} ngày</strong>).
                  </p>
                  <p style="font-size: 15px; color: #555; line-height: 1.6;">
                    Đừng nản lòng nhé! Việc hình thành thói quen cần sự kiên trì. Hãy bắt đầu lại một chuỗi mới ngay hôm nay để duy trì lối sống lành mạnh!
                  </p>
                  <p style="font-size: 14px; color: #777; text-align: center; margin-top: 30px; border-top: 1px solid #eee; padding-top: 15px;">
                    Hãy đăng nhập vào LifeOS Dashboard để tiếp tục theo dõi thói quen nhé!
                  </p>
                </div>
              `;

              const resend = new Resend(apiKey);
              try {
                await resend.emails.send({
                  from: 'onboarding@resend.dev',
                  to: user.email,
                  subject: `[LifeOS] Tiếc Quá: Chuỗi Thói Quen "${habit.name}" Đã Bị Ngắt Quãng`,
                  html: htmlContent
                });
                console.log(`[Scheduler]: Sent lost streak email to ${user.email} successfully.`);
              } catch (sendErr) {
                console.error(`[Scheduler]: Failed to send lost streak email to ${user.email}:`, sendErr);
              }
            }
          }
        }
      } catch (habitErr) {
        console.error(`[Scheduler]: Failed to recalculate streak for habit ID ${habit._id}:`, habitErr);
      }
    }

    console.log('[Scheduler]: Habit streak recalculation completed successfully.');
  } catch (err) {
    console.error('[Scheduler]: Error in habit streak recalculation job:', err);
  }
};

// Schedule job to run in Vietnam Time
const startScheduler = () => {
  // 1. Deadline checker: daily at 8:00 AM
  cron.schedule('0 8 * * *', async () => {
    await checkAndNotifyDeadlines();
  }, {
    timezone: 'Asia/Ho_Chi_Minh'
  });

  // 2. Habit streak recalculation: daily at 12:05 AM
  cron.schedule('5 0 * * *', async () => {
    await recalculateAllHabitStreaks();
  }, {
    timezone: 'Asia/Ho_Chi_Minh'
  });

  // 3. Habit reminder for uncompleted habits: daily at 10:00 PM (22:00)
  cron.schedule('0 22 * * *', async () => {
    await checkAndNotifyUncompletedHabits();
  }, {
    timezone: 'Asia/Ho_Chi_Minh'
  });
};

module.exports = {
  startScheduler,
  checkAndNotifyDeadlines,
  recalculateAllHabitStreaks,
  checkAndNotifyUncompletedHabits
};
