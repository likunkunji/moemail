ALTER TABLE `email_share` ADD `revoked_at` integer;--> statement-breakpoint
ALTER TABLE `email` ADD `deleted_at` integer;--> statement-breakpoint
ALTER TABLE `email` ADD `purge_after` integer;--> statement-breakpoint
CREATE INDEX `email_user_deleted_idx` ON `email` (`userId`,`deleted_at`,`expires_at`);--> statement-breakpoint
CREATE INDEX `email_purge_after_idx` ON `email` (`purge_after`);--> statement-breakpoint
ALTER TABLE `message_share` ADD `revoked_at` integer;--> statement-breakpoint
-- Give existing expired mailboxes a full retention window during the upgrade.
UPDATE `email`
SET `deleted_at` = CAST(strftime('%s', 'now') AS integer) * 1000,
    `purge_after` = CAST(strftime('%s', 'now') AS integer) * 1000 + 2592000000
WHERE `expires_at` <= CAST(strftime('%s', 'now') AS integer) * 1000;--> statement-breakpoint
UPDATE `email_share` SET `revoked_at` = CAST(strftime('%s', 'now') AS integer) * 1000
WHERE `email_id` IN (SELECT `id` FROM `email` WHERE `deleted_at` IS NOT NULL);--> statement-breakpoint
UPDATE `message_share` SET `revoked_at` = CAST(strftime('%s', 'now') AS integer) * 1000
WHERE `message_id` IN (SELECT `id` FROM `message` WHERE `emailId` IN
  (SELECT `id` FROM `email` WHERE `deleted_at` IS NOT NULL));