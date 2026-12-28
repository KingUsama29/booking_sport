import cron from 'node-cron';

export function startExpiryCron({ bookingService, schedule = '* * * * *', logger = null }) {
  let isRunning = false;

  const task = cron.schedule(
    schedule,
    async () => {
      if (isRunning) {
        if (logger) {
          logger.warn('previous booking expiry cron tick still running; skipping tick');
        }
        return;
      }

      isRunning = true;
      try {
        const summary = await bookingService.reconcileExpiredBookings();
        if (logger && summary.checked > 0) {
          logger.info({ summary }, 'booking expiry reconciliation tick completed');
        }
      } catch (err) {
        if (logger) {
          logger.error({ err }, 'booking expiry cron tick failed');
        }
      } finally {
        isRunning = false;
      }
    },
    {
      timezone: 'Asia/Jakarta',
    }
  );

  return task;
}

