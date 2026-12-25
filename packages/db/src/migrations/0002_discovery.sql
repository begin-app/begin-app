CREATE TABLE `campus` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`normalized_name` text NOT NULL,
	`country_code` text NOT NULL,
	`city_id` text NOT NULL,
	`latitude` real,
	`longitude` real,
	`created_by_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`city_id`) REFERENCES `place`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `campus_city_name_uq` ON `campus` (`city_id`,`normalized_name`);--> statement-breakpoint
CREATE INDEX `campus_country_idx` ON `campus` (`country_code`);--> statement-breakpoint
CREATE INDEX `campus_lat_lng_idx` ON `campus` (`latitude`,`longitude`);--> statement-breakpoint
CREATE TABLE `connection` (
	`id` text PRIMARY KEY NOT NULL,
	`requester_id` text NOT NULL,
	`addressee_id` text NOT NULL,
	`pair_key` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`note` text,
	`created_at` integer NOT NULL,
	`responded_at` integer,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`requester_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`addressee_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `connection_pair_key_unique` ON `connection` (`pair_key`);--> statement-breakpoint
CREATE INDEX `connection_addressee_status_idx` ON `connection` (`addressee_id`,`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `connection_requester_status_idx` ON `connection` (`requester_id`,`status`,`created_at`);--> statement-breakpoint
CREATE TABLE `discovery_preference` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`discoverable` integer DEFAULT true NOT NULL,
	`location_visibility` text DEFAULT 'area' NOT NULL,
	`radius_km` integer DEFAULT 10 NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `discovery_preference_user_id_unique` ON `discovery_preference` (`user_id`);--> statement-breakpoint
CREATE TABLE `place` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`country_code` text NOT NULL,
	`parent_id` text,
	`scope_key` text NOT NULL,
	`name` text NOT NULL,
	`normalized_name` text NOT NULL,
	`latitude` real,
	`longitude` real,
	`created_by_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`parent_id`) REFERENCES `place`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `place_kind_scope_name_uq` ON `place` (`kind`,`scope_key`,`normalized_name`);--> statement-breakpoint
CREATE INDEX `place_parent_idx` ON `place` (`parent_id`);--> statement-breakpoint
CREATE INDEX `place_kind_country_idx` ON `place` (`kind`,`country_code`);--> statement-breakpoint
CREATE TABLE `user_block` (
	`id` text PRIMARY KEY NOT NULL,
	`blocker_id` text NOT NULL,
	`blocked_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`blocker_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`blocked_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_block_pair_uq` ON `user_block` (`blocker_id`,`blocked_id`);--> statement-breakpoint
CREATE INDEX `user_block_blocked_idx` ON `user_block` (`blocked_id`);--> statement-breakpoint
CREATE TABLE `user_location` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`country_code` text,
	`region_id` text,
	`city_id` text,
	`locality_id` text,
	`campus_id` text,
	`latitude` real,
	`longitude` real,
	`geohash` text,
	`coordinates_updated_at` integer,
	`change_count` integer DEFAULT 0 NOT NULL,
	`change_window_started_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`region_id`) REFERENCES `place`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`city_id`) REFERENCES `place`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`locality_id`) REFERENCES `place`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`campus_id`) REFERENCES `campus`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_location_user_id_unique` ON `user_location` (`user_id`);--> statement-breakpoint
CREATE INDEX `user_location_lat_lng_idx` ON `user_location` (`latitude`,`longitude`);--> statement-breakpoint
CREATE INDEX `user_location_geohash_idx` ON `user_location` (`geohash`);--> statement-breakpoint
CREATE INDEX `user_location_city_idx` ON `user_location` (`city_id`);--> statement-breakpoint
CREATE INDEX `user_location_locality_idx` ON `user_location` (`locality_id`);--> statement-breakpoint
CREATE INDEX `user_location_campus_idx` ON `user_location` (`campus_id`);--> statement-breakpoint
CREATE TABLE `user_report` (
	`id` text PRIMARY KEY NOT NULL,
	`reporter_id` text,
	`reported_id` text NOT NULL,
	`reason` text NOT NULL,
	`details` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`reporter_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`reported_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_report_pair_uq` ON `user_report` (`reporter_id`,`reported_id`);--> statement-breakpoint
CREATE INDEX `user_report_reported_idx` ON `user_report` (`reported_id`);