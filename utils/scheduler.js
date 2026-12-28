const cron = require('node-cron');
const User = require('../models/User');
const Task = require('../models/Task');
const Notification = require('../models/Notification');
const Habit = require('../models/Habit');
const HabitLog = require('../models/HabitLog');
const Subscription = require('../models/Subscription');
const Meeting = require('../models/Meeting');
const MeetingAttendance = require('../models/MeetingAttendance');
const { evaluateAbsenceThresholds } = require('../controllers/meetingControllers');
const { getUserEntitlements } = require('../middleware/subscription');
const { sendEmail } = require('./email');
const { clearUserCache } = require('./cache');
const { emitToUser, emitUnreadCount, emitNewNotification, emitTaskDeadlines, checkAndEmitSubscriptionStatus } = require('./socket');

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

    for (const user of users) {
      const tasks = await Task.find({
        userId: user._id,
        status: { $nin: ['DONE', 'DELETED', 'PURGED'] },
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

        let hasNewDeadlineNotif = false;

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
            hasNewDeadlineNotif = true;
            emitToUser(user._id, 'notification:new', notification);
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

        if (hasNewDeadlineNotif) {
          await clearUserCache('notifications', user._id);
          await emitUnreadCount(user._id);
        }
        emitTaskDeadlines(user._id, { overdue, approaching });

        // 2. Send email notification warning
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

        try {
          await sendEmail({
            to: user.email,
            subject: '[LifeOS] Cảnh Báo Quá Hạn & Sắp Hết Hạn Deadline Tự Động',
            html: htmlContent
          });
          console.log(`[Scheduler]: Sent deadline email notification to ${user.email} successfully.`);
        } catch (sendErr) {
          console.error(`[Scheduler]: Failed to send email to ${user.email}:`, sendErr);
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

    for (const user of users) {
      // Find all active daily habits for this user (excluding soft-deleted)
      const dailyHabits = await Habit.find({
        userId: user._id,
        isActive: true,
        status: { $nin: ['DELETED', 'PURGED'] },
        frequency: 'DAILY'
      });

      const uncompletedHabitsForUser = [];

      for (const habit of dailyHabits) {
        // Find if they have checked in today
        const log = await HabitLog.findOne({
          habitId: habit._id,
          checkinDate: todayLocal
        });

        const isCompletedToday = log && (log.count || 1) >= (habit.targetCount || 1);
        if (!isCompletedToday) {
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
            await clearUserCache('notifications', user._id);
            await emitNewNotification(user._id, notification);
            console.log(`[Scheduler]: Created uncompleted habit notification for "${habit.name}" (User: ${user.email})`);
          }
        }
      }

      // If user has uncompleted habits, send email
      if (uncompletedHabitsForUser.length > 0) {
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

        try {
          await sendEmail({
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

    // Find all active habits (excluding soft-deleted)
    const habits = await Habit.find({ isActive: true, status: { $nin: ['DELETED', 'PURGED'] } });
    console.log(`[Scheduler]: Found ${habits.length} active habits to recalculate.`);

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
          await clearUserCache('notifications', habit.userId);
          await emitNewNotification(habit.userId, notification);

          // 2. Send email warning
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

            try {
              await sendEmail({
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
      } catch (habitErr) {
        console.error(`[Scheduler]: Failed to recalculate streak for habit ID ${habit._id}:`, habitErr);
      }
    }

    console.log('[Scheduler]: Habit streak recalculation completed successfully.');
  } catch (err) {
    console.error('[Scheduler]: Error in habit streak recalculation job:', err);
  }
};

// Checks paid subscriptions expiring within 2 days or already expired, emits Socket.IO + DB notification + email
const checkAndNotifySubscriptions = async () => {
  try {
    console.log('[Scheduler]: Starting automatic subscription expiry check...');
    const now = new Date();
    const twoDaysLater = new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000);

    const candidateSubs = await Subscription.find({
      tier: { $in: ['PLUS', 'PRO'] },
      status: 'ACTIVE',
      endDate: { $ne: null, $lte: twoDaysLater }
    });

    console.log(`[Scheduler]: Found ${candidateSubs.length} paid subscription(s) expiring within 2 days or expired.`);

    for (const sub of candidateSubs) {
      try {
        const result = await checkAndEmitSubscriptionStatus(sub.userId);
        if (!result) continue;

        const user = await User.findById(sub.userId).select('name email');
        if (!user || !user.email) continue;

        const isExpired = result.event === 'EXPIRED';
        const subject = isExpired
          ? `[LifeOS] Gói ${result.previousTier} của bạn đã hết hạn`
          : `[LifeOS] Nhắc nhở: Gói ${result.tier} sắp hết hạn (còn ${result.daysRemaining} ngày)`;

        const htmlContent = `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e0e0e0; border-radius: 8px;">
            <h2 style="color: ${isExpired ? '#d32f2f' : '#f57c00'}; text-align: center;">
              ${isExpired ? 'Gói dịch vụ đã hết hạn' : 'Gói dịch vụ sắp hết hạn'} - LifeOS
            </h2>
            <p style="font-size: 16px; color: #555;">Xin chào ${user.name || 'bạn'},</p>
            <p style="font-size: 15px; color: #333; line-height: 1.6;">${result.message}</p>
            <p style="font-size: 14px; color: #777; text-align: center; margin-top: 24px; border-top: 1px solid #eee; padding-top: 15px;">
              Đăng nhập vào LifeOS để gia hạn gói dịch vụ bất cứ lúc nào!
            </p>
          </div>
        `;

        try {
          await sendEmail({ to: user.email, subject, html: htmlContent });
          console.log(`[Scheduler]: Sent subscription ${result.event} email to ${user.email}.`);
        } catch (sendErr) {
          console.error(`[Scheduler]: Failed to send subscription email to ${user.email}:`, sendErr);
        }
      } catch (subErr) {
        console.error(`[Scheduler]: Error processing subscription ${sub._id}:`, subErr);
      }
    }

    console.log('[Scheduler]: Subscription expiry check completed.');
  } catch (err) {
    console.error('[Scheduler]: Error in subscription expiry check job:', err);
  }
};

// Keep Python AI Service awake on Render Free Tier (ping every 10 minutes when remote URL is configured)
const keepAiServiceAlive = async () => {
  const baseUrl = (process.env.AI_SERVICE_URL || '').trim().replace(/\/+$/, '');
  if (!baseUrl || !baseUrl.startsWith('https://')) {
    return;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(`${baseUrl}/health`, {
      method: 'GET',
      signal: controller.signal
    });
    if (!res.ok) {
      console.warn(`[Scheduler]: AI service keep-alive returned HTTP ${res.status}`);
    }
  } catch (err) {
    console.warn(`[Scheduler]: AI service keep-alive ping failed: ${err.message}`);
  } finally {
    clearTimeout(timeout);
  }
};

// Phase 5: Scan ongoing meetings every 1 minute for stale/absent members exceeding absence threshold
const checkOngoingMeetingAttendance = async () => {
  try {
    const ongoingMeetings = await Meeting.find({
      status: 'ONGOING',
      'attendanceSettings.enabled': { $ne: false }
    });

    if (ongoingMeetings.length === 0) return;

    const now = new Date();
    const staleMs = 2 * 60 * 1000; // If no heartbeat for 2 minutes, treat as absent

    for (const meeting of ongoingMeetings) {
      // Heartbeats are rejected while the host's plan lacks face attendance, so missing
      // heartbeats say nothing about absence. Restart the clock instead of raising alerts.
      const hostEntitlements = await getUserEntitlements(meeting.hostId);
      if (!hostEntitlements?.features?.canUseFaceAttendance) {
        await MeetingAttendance.updateMany(
          { meetingId: meeting._id, status: { $ne: 'LEFT' }, lastHeartbeatAt: { $ne: null } },
          { $set: { lastHeartbeatAt: now, absentSince: null, warningSentAt: null, absenceAlertSentAt: null } }
        );
        continue;
      }

      const records = await MeetingAttendance.find({
        meetingId: meeting._id,
        status: { $ne: 'LEFT' }
      }).populate('userId', '_id name avatar');

      for (const rec of records) {
        const memberId = rec.userId?._id || rec.userId;
        if (String(memberId) === String(meeting.hostId)) continue;

        let dirty = false;
        const lastBeatMs = rec.lastHeartbeatAt ? new Date(rec.lastHeartbeatAt).getTime() : 0;
        const isStale = lastBeatMs > 0 && now.getTime() - lastBeatMs >= staleMs;

        if (isStale && rec.status === 'PRESENT') {
          rec.status = 'ABSENT';
          rec.absentSince = rec.absentSince || new Date(lastBeatMs + staleMs);
          dirty = true;
        }

        if (rec.absentSince) {
          const outcome = await evaluateAbsenceThresholds({
            meeting,
            record: rec,
            memberUser: rec.userId,
            now
          });
          if (outcome.warningSent || outcome.alertSent) {
            dirty = true;
          }
        }

        if (dirty) {
          await rec.save();
        }
      }
    }
  } catch (err) {
    console.error('[Scheduler]: Error in meeting attendance scanner:', err.message);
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

  // 4. Subscription expiry checker (<= 2 days or expired): daily at 9:00 AM
  cron.schedule('0 9 * * *', async () => {
    await checkAndNotifySubscriptions();
  }, {
    timezone: 'Asia/Ho_Chi_Minh'
  });

  // 5. Python AI Service keep-alive ping: every 10 minutes (only for remote HTTPS AI_SERVICE_URL)
  cron.schedule('*/10 * * * *', async () => {
    await keepAiServiceAlive();
  }, {
    timezone: 'Asia/Ho_Chi_Minh'
  });

  // 6. Phase 5 Ongoing Meeting AI Attendance 10-minute absence scanner: every 1 minute
  cron.schedule('* * * * *', async () => {
    await checkOngoingMeetingAttendance();
  }, {
    timezone: 'Asia/Ho_Chi_Minh'
  });
};

module.exports = {
  startScheduler,
  checkAndNotifyDeadlines,
  recalculateAllHabitStreaks,
  checkAndNotifyUncompletedHabits,
  checkAndNotifySubscriptions,
  keepAiServiceAlive,
  checkOngoingMeetingAttendance
};
