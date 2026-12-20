import { URL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, writeFileSync } from "node:fs";

export function fixture(file: string) {
  writeFileSync(file, "", { flag: "wx", mode: 0o600 });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode=WAL");
  db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
  db.exec(`
 CREATE TABLE sessions (token_hash TEXT);
 CREATE TABLE local_credentials (password_hash TEXT);
 INSERT INTO sessions VALUES('not for import');
 INSERT INTO local_credentials VALUES('not for import');
 INSERT INTO users(id,email,auth_subject,created_at) VALUES(10,'One@example.test','old-id',100),(11,'two@example.test','alt-id',101),(35,'gone@example.test','deleted',102);
 DELETE FROM users WHERE id=35;
 INSERT INTO push_subscriptions(user_id,endpoint,p256dh,auth_secret) VALUES(10,'test','device','key');
 INSERT INTO subscriptions(user_id,customer_ref,subscription_ref,status,period_start,period_end,allowance_micros) VALUES(10,'cus_test','sub_test','active',1,5,50000);
 INSERT INTO processed_events VALUES('evt_test',999);
 INSERT INTO ideas(id,user_id,title,created_at) VALUES(70,10,'Optics',2);
 INSERT INTO ideas(id,user_id,parent_id,title,created_at) VALUES(50,10,70,'Refraction',3);
 INSERT INTO variant_groups VALUES(7,10,50);
 INSERT INTO items(id,user_id,idea_id,prompt,answer,created_at,due_at,stability,variant_group_id) VALUES(2,10,50,'Why?','Light bends',5,9,0.323187294152736,7);
 INSERT INTO learning_resources(id,user_id,item_id,kind,title,body,created_at) VALUES(90,10,2,'article','Café ☕','source',8);
 UPDATE items SET source_material_id=90 WHERE id=2;
 INSERT INTO reviews(id,user_id,item_id,at,answer,verdict,reason) VALUES(41,10,2,12,'Light bends','right','Agrees');
 INSERT INTO feedback(user_id,note,path,card_ref,screenshot_png,created_at) VALUES(10,'note','/','','',11);
 UPDATE feedback SET screenshot_png=zeroblob(524288);
 INSERT INTO agent_tokens(user_id,name,token_hash,can_add,created_at,revoked_at) VALUES(10,'write','hash1',1,2,0),(11,'read','hash2',0,2,7);
 WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<300)
 INSERT INTO usage(user_id,at,kind,cost_micros) SELECT 10,i,'judge',1 FROM n;
 `);
  db.prepare("UPDATE users SET about=? WHERE id=10").run(
    "'; DROP TABLE users; --\0still here",
  );
  db.close();
}

export function sample(file: string) {
  fixture(file);
  const db = new DatabaseSync(file);
  db.exec(readFileSync(new URL("./live.sql", import.meta.url), "utf8"));
  db.exec(`CREATE TABLE _litestream_seq(id INTEGER PRIMARY KEY,seq INTEGER);
    INSERT INTO _litestream_seq VALUES(1,111);
    UPDATE ideas SET topic_focus=1 WHERE id=70;
    INSERT INTO kept_questions VALUES(3,10,41,'What else bends light?',33);
    INSERT INTO visual_image_jobs(user_id,request_hash,estimated_cost_cents,created_at,data)
      VALUES(10,'example',1,12,zeroblob(2700000));
    INSERT INTO subscriptions(user_id,customer_ref,subscription_ref,status,period_start,period_end,allowance_micros)
      VALUES(11,'','trial-nocard-11','ended',1,5,50000);`);
  db.close();
}
if (import.meta.main) {
  if (process.argv.length !== 3) throw Error("provide an absent SQLite path");
  sample(process.argv[2]);
}
