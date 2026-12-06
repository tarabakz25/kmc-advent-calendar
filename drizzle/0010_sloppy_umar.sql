CREATE TABLE "entry_like" (
	"id" serial PRIMARY KEY NOT NULL,
	"entry_id" integer NOT NULL,
	"user_id" text NOT NULL,
	"count" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "entry_like_once" UNIQUE("entry_id","user_id"),
	CONSTRAINT "entry_like_count_range" CHECK ("entry_like"."count" between 1 and 10)
);
--> statement-breakpoint
ALTER TABLE "entry_like" ADD CONSTRAINT "entry_like_entry_id_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."entry"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_like" ADD CONSTRAINT "entry_like_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;