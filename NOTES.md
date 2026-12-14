## Fleet and Dispatch API: Step 1, project skeleton and migrations

### Why .gitignore comes before anything else
I created .gitignore (with node_modules and .env) before my first commit. Git remembers every file it has ever tracked, so a secret committed once stays in history even if I delete it later. Ignoring .env from the start means the database password can never be committed by accident.

### Why one DATABASE_URL
The database settings live in one variable, DATABASE_URL, read by the pg Pool through connectionString. It is one value to set instead of five, and the same name works on my laptop and on Render, only the value changes. If the password has special characters like @, I must URL-encode them (@ becomes %40) or the string is misread.

### Why a /health route
GET /health returns 200 with a short JSON status, so I can check that the server is up before testing anything else. At startup the app also runs SELECT 1 through the pool, which proves the database connection works before any real route depends on it.

### Why migrations instead of editing one schema.sql
A migration is a numbered, recorded change to the database. schema.sql is fine for one fresh database, but on a live database CREATE TABLE fails because the table already exists, and adding DROP TABLE would delete real user data. A migration describes only what changes, such as adding a column, so the rows survive. The migration tool keeps a small table of which migrations have already run, and applies only the new ones, in order. Because of that, my laptop, Neon and my test database all end up with the same schema. Rollbacks are limited: an undo step cannot bring back data from a dropped column, so a wrong change is usually fixed by writing a new migration. I never edit a migration that has already been applied. I write a new one, because the tool would not notice the edit and my databases would quietly differ.

## Fleet and Dispatch API: Step 2, the users migration

### Why TIMESTAMPTZ and NOT NULL for created_at
TIMESTAMP stores a clock reading with no time zone, so the same value could mean different moments on my laptop, Render and Neon. TIMESTAMPTZ stores an exact moment and converts it for display. I also made created_at NOT NULL with DEFAULT NOW(), because a column with only a default can still be set to NULL by an insert that names it. Delivery attempts and events will depend on correct times, so I started the habit here.

### Why a unique index on LOWER(email)
A plain UNIQUE on email is case-sensitive, so Ada@club.com and ada@club.com would count as two different accounts. A unique index on LOWER(email) makes the database reject the second one. The index does not clean the value I store, so my code must still lowercase the email before saving it and before every login lookup.

### Why role is VARCHAR with a CHECK
The CHECK limits role to admin, dispatcher and courier, so a typo like "dispacher" is rejected by the database itself, even if my code has a bug. I used a CHECK instead of a Postgres ENUM because adding a new role later is a plain ALTER TABLE on a CHECK, while changing an ENUM is clumsier.

### Why the down step uses DROP TABLE IF EXISTS
Every migration has an up step (apply the change) and a down step (undo it). IF EXISTS stops the undo from crashing if the table is already gone. A down step on a table with real data deletes that data, so I only run it on my local database, never on Neon.

### How I checked the result
I ran the migration, connected with psql, and ran \d users. That showed the real column types, the NOT NULL settings, the unique lower-case email index and the role check, so I know the database matches what I wrote and not just what I intended.

## Fleet and Dispatch API: Step 3, the first-admin seed script

### Why a seed script creates the first admin
POST /auth/register will be admin-only, so on a fresh database nobody could ever create the first account. A one-time script solves that: it creates the first admin directly in the database, and from then on only an admin can register new users.

### Why the credentials come from environment variables
The script file goes into git, so a password written in it would be public history forever. ADMIN_EMAIL and ADMIN_PASSWORD live in .env, which is git-ignored, and .env.example holds only the names. The same script works on any environment, and the values change per place. The password is the real secret. On Neon I will run it once with a different password, set only in my terminal for that run, and never reuse the local one.

### Why the script hashes the password and lowercases the email
The password is hashed with bcrypt before it is saved, so the database never holds the real password. The email is lowercased because my unique index is on LOWER(email), and my login lookup will lowercase it too, so both sides compare the same way.

### Why the script is safe to run twice
It uses ON CONFLICT on the same lower-case email expression as the unique index, so a second run does not create a second admin or crash. A seed script that breaks when repeated is dangerous, because someone will repeat it.

## Git workflow for the fleet API

### Why a branch and pull request for every step
main must always work, because Render will deploy from it. Every step happens on its own branch (feat/auth-login, docs/git-workflow and so on), and it reaches main only through a pull request. If a step goes wrong, main was never touched. If it goes wrong after merging, git revert adds a new commit that undoes it, so I never use reset or force-push on main.

### Why squash and merge
Squashing turns a branch's small commits into one clean commit on main, so history reads as one commit per step, and undoing a step is one revert. The small commits stay visible inside the pull request.

### What a pull request contains
The code, any migration, and the NOTES entry for that step, plus a short description: what, why, how I tested, and database changes. I read the Files changed tab before merging to catch stray secrets and debug lines.

### What rollback does not cover
Reverting code does not undo a migration that already ran. A wrong migration is fixed with a new migration.

## Fleet and Dispatch API: Step 4, login

### Why route, controller and service are separate files
The route says where a request goes and which checks run first. The controller reads the request and sends the response. The service holds the rules and the database query. A blocked or invalid request never reaches the service, and the rules can be tested without Express.

### Why the same 401 for an unknown email and a wrong password
If the messages differed, an attacker could use the login route to find out which emails have accounts. Both cases return the same status and the same wording. Input that is missing or not a string is rejected earlier with a 400, before any database work.

### Why the email is lowercased before the lookup
My unique index is on LOWER(email), so I lowercase the email in the query too. Both sides then compare the same way.

### What the token holds
The JWT payload holds only id and role, signed with JWT_SECRET and expiring after JWT_EXPIRES_IN. Nothing sensitive goes inside it, because anyone can read a JWT's payload. The role is read from the verified token, never from the request body.

### Why the server refuses to start without a strong JWT_SECRET
If the secret were missing or short, tokens could be forged or guessed. The boot check stops the server with an error instead of letting it run unsafely.

### Why the login limiter counts failed attempts only
The limit is per IP and uses skipSuccessfulRequests, so real users who log in correctly are not blocked, while someone guessing passwords hits 429. I tested it and got [status/when].

## Fleet and Dispatch API: Step 5, authentication and authorization middleware

### Authentication vs authorization
authenticateToken answers "who are you?" It reads the Authorization header, expects Bearer followed by the token, verifies it with JWT_SECRET, and puts id and role on req.user. authorizeRoles answers "are you allowed here?" It checks req.user.role against the allowed list. A failure of the first returns 401 and a failure of the second returns 403, so a caller can tell "log in" from "you may not do this".

### Why every token failure returns the same 401
A missing header, a malformed one, a bad signature and an expired token all return the same 401 and message. The caller learns nothing about which part failed, and I don't leak how my tokens work.

### Why /auth/me selects only the columns it returns
The query selects id, name, email and role by the id from the verified token, so password_hash is never loaded into the response code at all. A column that is never selected cannot be leaked by a mistake.

### Why JWT_EXPIRES_IN is 15 minutes
A short expiry shrinks the window an attacker has with a stolen token. The cost is that users must log in again every 15 minutes, because this project has no refresh tokens. That is fine for dispatchers using Postman. I will revisit it when couriers start using the API, either with a longer expiry or by adding refresh tokens on purpose.

### Why authenticateToken does not check the database on every request
A JWT is valid until it expires, so a user who is deactivated or whose role changes keeps their old access until their current token runs out. I accept this because it saves a database query on every request, and the 15-minute expiry limits the window. If I needed instant revocation, I would check is_active in the database, at least on sensitive routes such as admin registration.

### Why POST /auth/register is admin-only
There is no public sign-up. Staff accounts are created by an admin, so the route sits behind authenticateToken and then authorizeRoles('admin'). The first admin comes from the seed script, and every other account comes through this route.

### Why a role in the request body is safe here
Taking the role from the body would be dangerous on a public route, because anyone could ask to be admin. Here the route is protected first, so only an admin ever reaches the code that reads it. The value is also checked against the three allowed roles (admin, dispatcher, courier), and the database CHECK constraint is a second line of defence.

### Why I catch the unique violation instead of checking the email first
If I looked up the email and then inserted, two simultaneous requests could both pass the check, and one would fail later with a confusing error. Instead I insert and catch Postgres error code 23505, which means a unique violation, and return 409 for that code only. Every other error returns a fixed 500 message. This is the same idea as the atomic UPDATE in my first project: let the database be the one place that decides.

### Why the response never contains password_hash
The insert returns only id, name, email and role. The hash is stored but never sent back.

### Why shipments.status has a CHECK as well as code validation
My code validates the status first, so the caller gets a clear 400. The database CHECK is the last line of defence for anything that does not go through that code: a typo in one query, a seed script, an import, or a hand-typed UPDATE in psql. The real cost of having the rule in two places is maintenance, not speed. Adding a status means changing the code list and writing a migration for the constraint, and if I forget one, they drift apart. I keep the statuses in one constant in my code and note above the CHECK that the two must match. A CHECK only controls which values are allowed. It cannot control which transitions are allowed, because that needs the previous status, so transition rules live in my code, inside the transaction.

## Fleet and Dispatch API: Step 6, shipments and shipment_events migration

### Why shipments.status has a CHECK as well as code validation
My code validates the status first, so the caller gets a clear 400. The database CHECK is the last line of defence for anything that does not go through that code: a typo in one query, a seed script, an import, or a hand-typed UPDATE in psql. The real cost of having the rule in two places is maintenance, not speed. Adding a status means changing the code list and writing a migration for the constraint, and if I forget one, they drift apart. I keep the statuses in one constant in my code and note above the CHECK that the two must match. A CHECK only controls which values are allowed. It cannot control which transitions are allowed, because that needs the previous status, so transition rules live in my code, inside the transaction.

### Why from_status can be NULL
The very first event of a shipment (its creation) has no previous status, so from_status allows NULL and its CHECK explicitly accepts NULL. to_status is NOT NULL, because every event moves to some status.

### Why ON DELETE RESTRICT on the event history
shipment_events.shipment_id first used CASCADE, which would silently delete a shipment's whole history when the shipment was deleted. An audit trail exists to survive. My design cancels shipments and never deletes them, so RESTRICT makes the database refuse the one action the design never allows. created_by and changed_by also use RESTRICT, so a user who touched a shipment cannot be deleted.

### Why receiver_phone is text
Nigerian numbers start with 0, and a number type would drop it. A phone number is an identifier, not something I do arithmetic on, so it is stored as VARCHAR.

### Why weight_kg is NUMERIC with a CHECK above zero
NUMERIC stores exact decimals, so 2.5 kg stays 2.5. A float could store a rounding error. The CHECK (weight_kg > 0) rejects zero and negative weights at the database level.

### Why tracking_number is just UNIQUE in the database
The database only guarantees no duplicates. The value itself is generated in my code as a random, non-sequential string, so strangers cannot walk through other shipments' public status by counting.

### Why indexes on status and shipment_id
I will filter shipments by status and fetch a shipment's events by shipment_id. Indexes make those lookups fast. An index also makes writes slightly slower, so I only add the ones I know I need.

### Why updated_at needs help from my code
DEFAULT now() applies only when a row is inserted. Nothing updates the column on later changes, so my status UPDATE queries must set updated_at = NOW() themselves.

### How I checked the result
I ran the migration, ran down and up again to prove the down step works, then used \d on both tables to confirm the real columns, checks and foreign keys match what I intended.

### Why creating a shipment and logging its first event is one transaction
Creating a shipment inserts a row into shipments and a first row into shipment_events. If the second insert fails, the first must be undone, or I would have a shipment with no history. A transaction makes the pair all or nothing: BEGIN, both inserts, COMMIT, and ROLLBACK if anything throws. A single SQL statement is atomic on its own, which is why one UPDATE ... RETURNING was enough in my first project, but two statements need an explicit transaction.

### How transactions work with the pg Pool
pool.query() can use a different connection for each call, so a BEGIN and the inserts after it could land on different connections and there would be no transaction. I borrow one client with pool.connect(), run everything on that client, and release it in a finally block. Forgetting to release leaks connections until the pool is exhausted and the app hangs.


## Fleet and Dispatch API: Step 7, creating shipments

### Why creating a shipment and logging its first event is one transaction
Creating a shipment inserts a row into shipments and a first row into shipment_events. If the second insert fails, the first must be undone, or I would have a shipment with no history. A transaction makes the pair all or nothing: BEGIN, both inserts, COMMIT, and ROLLBACK if anything throws. A single SQL statement is atomic on its own, which is why one UPDATE ... RETURNING was enough in my first project, but two statements need an explicit transaction. I proved it by running a script that inserted a shipment and then threw an error on purpose: the row count did not change.

### How transactions work with the pg Pool
pool.query() can use a different connection for each call, so a BEGIN and the inserts after it could land on different connections and there would be no transaction. I borrow one client with pool.connect(), run everything on that client, and release it in a finally block. Forgetting to release leaks connections until the pool is exhausted and the app hangs. The helper lives in one place and I will reuse it for dispatch.

### Why changed_by comes from the token, not the body
The first event records who created the shipment. I take that id from req.user, which comes from the verified token, so a caller cannot claim to be someone else.

### What happens if a tracking number collides
The database guarantees uniqueness with a UNIQUE constraint, and my code generates a random, non-sequential number from at least 8 random bytes, so a collision is extremely unlikely. If an insert hits the unique violation (code 23505 on the tracking number constraint), I rerun the whole transaction with a new number, up to 3 attempts, and return a fixed 500 if all fail. I retry the whole transaction because a failed statement leaves a Postgres transaction unusable until ROLLBACK. I only retry that specific error, so other failures are not hidden. I tested it by forcing a duplicate and it returned the right error message after the third attempt.

### Why not piece IDs in v1
A piece ID would let one tracking number cover several parcels. That is a different problem from collisions and it changes the data model (a pieces table, and status per piece or per shipment), so it is out of scope for v1. It is on my list for v2.

## Fleet and Dispatch API: Step 8, reading shipments

### Why list routes cap the limit
A caller who asks for a huge limit could use up my server's memory and slow the database for everyone. I use a default limit, a maximum of 50, and I reject invalid page and limit values (not a whole number, zero, negative, or above 50) with a 400. I chose rejecting over silently clamping because a quiet correction hides a mistake in the caller's code, and a caller who asked for 500 rows could wrongly think they received everything. A clear error makes the problem visible.

### Why filter values never go into the SQL string
If I paste a caller's text into the query, a quote character can end my string early and the rest becomes SQL code the caller wrote (SQL injection). With parameterised queries ($1, $2) the SQL and the values travel separately, so the database treats the values only as data. Placeholders cannot be used for column names or ASC/DESC, so anything like that must be checked against a fixed list in my code. Parameters stop injection but do not replace validation, so I also check each filter against allowed values and return 400 for bad ones.

### How the dynamic WHERE clause is built
I add a condition only for the filters the caller actually sent, and each value gets the next numbered placeholder. The conditions and the values live in two arrays that grow together, so the placeholder numbers always match. The total count uses the same WHERE with no LIMIT.

### Why a stable order
The list is ordered by created_at DESC, id DESC. Without a fixed order, pages can overlap or skip rows between requests, because the database may return rows in any order. The id breaks ties between shipments created at the same moment.

### Why the list and the single-shipment route return different amounts
The single shipment returns the shipment and its events, oldest first, because one shipment's history is small and is the reason for opening it. The list does not include events, because it returns many shipments at once, and attaching every shipment's history would make the response large and slow for data a list view rarely needs. A caller who wants the history opens that one shipment.

### Why 400 and 404 are different
An id that is not a positive whole number is malformed, so it returns 400 without touching the database. A valid id with no matching row returns 404.

### Who can read shipments for now
Admins and dispatchers only. Couriers get access to their own assignments in the dispatch step, after assignments exist.


## Fleet and Dispatch API: Step 9, shipment status changes

### Why the allowed transitions are data in one constant
The allowed moves from my spec live in one object, where each status lists the statuses it can go to. The status route and the dispatch step both read it, so there is one source of truth and no second list to drift out of date. A terminal status has an empty list, so every move out of it is refused.

### Who may make each move
Assigning and unassigning will only happen through the assign routes, and delivered and failed only through delivery attempts. This route handles only picked_up, in_transit and cancelled. Any other status returns 409, even if it is a valid status, because otherwise a shipment could be marked assigned with no assignment row, or delivered with no attempt record.

### Why the status is read with FOR UPDATE inside the transaction
The transaction makes the status update and the event insert all or nothing. That is a different protection from the lock. Two people can change the same shipment at the same moment, and if both read the status first and then updated it, both would pass the transition check against the old status, even though each transaction on its own was all or nothing. SELECT ... FOR UPDATE locks the row until my transaction ends, so the second request waits, then reads the new status and is checked against the truth. This is the same problem as the single-use reset token in my first project, but with two statements, so it needs a lock and a transaction instead of one UPDATE.

### What happens when a move is refused
A refused move returns 409 and changes nothing: no status update and no event row. If the code throws partway, the transaction rolls back, so the status and the event log can never disagree.

### Why 400, 404 and 409 are different
A malformed id or an unknown status is bad input (400). A shipment that does not exist is 404. A valid request that breaks a business rule, such as a move my table does not allow, is a conflict with the shipment's current state (409).

### Why updated_at is set in the query
DEFAULT now() only applies at insert, so the status UPDATE sets updated_at = NOW() itself.

### What is deferred to dispatch
Cancelling an assigned shipment must also close its assignment (completed_at). There is no assignments table yet, so a code comment marks the place. Courier access also waits for dispatch.

### How I tested race conditions
I sent two requests for the same shipment at the same time. The one that reached the server first made the change, and the second waited, then worked from the first one's result, and got a 409. There was exactly one event for the change.


## Fleet and Dispatch API: Step 10, vehicles and maintenance migrations

### Why plate numbers are unique on one cleaned-up value
A plain UNIQUE on plate_number is case-sensitive and counts spaces, so abc-123de, ABC-123DE and a plate with a stray trailing space would count as three vehicles. A unique index on UPPER(BTRIM(plate_number)) makes the database reject the second one. The index blocks duplicates but does not clean the stored value, so my code must still trim and uppercase the plate before saving and before every lookup.


### Why status and type have CHECK constraints
Vehicle status (available, in_use, maintenance), vehicle type, and maintenance status (open, completed) are limited by CHECKs, so the database rejects a typo even if my code has a bug. The values are kept in one constant in my code, with a comment above each CHECK saying the two must match. The status of a vehicle changes only inside the transaction of the event that causes it, which I enforce in code in the dispatch and maintenance steps.

### Why a completed record must have serviced_at and an open one must not
A table-level CHECK ties status to serviced_at, so a maintenance record can never say it is completed without saying when, or say it is open while carrying a completion date. This matters because my vehicle downtime report will use started_at and serviced_at, and a bad pair would corrupt the report.

### Why only one open maintenance record per vehicle
A partial unique index on vehicle_id where status is open makes the database refuse a second open record for the same vehicle. A vehicle cannot be in the shop twice. Completed records are not limited, so a vehicle keeps its full maintenance history.

### Why NUMERIC(12, 2) for cost
Money needs exact decimals, and NUMERIC stores them exactly where a floating-point type could add rounding errors. Two decimal places match how naira amounts are written. Cost may be NULL, because a record can be opened before the price is known, and CHECK (cost IS NULL OR cost >= 0) rejects negative amounts at the database level. The column holds a number only, so amounts are assumed to be in naira and the docs must say so.

### Why RESTRICT on maintenance_records.vehicle_id
Maintenance history is a record that should survive. RESTRICT makes the database refuse to delete a vehicle that has maintenance records, which matches my design: vehicles are retired, never hard-deleted. I tested it by trying to delete a vehicle with records, and the database refused.

### How I checked the result
I ran the migration up, down, and up again, then tried bad data by hand in psql (a duplicate plate in a different case, an invalid type and status, a second open record, a completed record with no serviced_at, and so on) and confirmed that the database refused each one.

## Fleet and Dispatch API: Step 11, vehicle routes

### Why vehicle types and statuses live in one constant
The allowed values are kept in one constant in my code, matching the database CHECKs, with a comment saying the two must match. Validation, filters and the error messages all read the same list, so adding a value means changing one list and writing one migration.

### Why plates are normalised in code as well as in the index
The unique index is on UPPER(BTRIM(plate_number)), so the database refuses duplicates that differ only by case or surrounding spaces. The index does not clean the stored value, so a small function trims and uppercases the plate before every insert, update and lookup. The stored value, the index and the search all agree.

### Why the duplicate-plate 409 checks the constraint name
Error code 23505 means a unique violation, but it does not say which one. I return 409 only when error.constraint is the plate index, and every other error returns the fixed 500 message, so an unrelated failure is never reported as a duplicate plate.

### Why PATCH on a vehicle cannot change status
A vehicle's status changes only as a result of events inside their own transactions: dispatch sets in_use, ending an assignment sets available, and maintenance sets maintenance or available. If PATCH could set status directly, a caller could bypass those workflows and leave a vehicle's status out of sync with its active assignments or maintenance records. PATCH changes plate_number and type only.

### Why unknown fields return 400
If a body contains a field the route does not allow, I return 400 with VALIDATION_ERROR instead of ignoring it. Silently ignoring it hides a mistake in the caller's code, because a caller who sends status and gets a 200 might believe the status changed. POST /vehicles, PATCH /vehicles/:id and POST /shipments follow the same rule, so callers get the same behavior from every route.

### How the dynamic UPDATE is built
I add a column to the SET list only when the caller sent it. Each gets the next numbered placeholder, the values live in a matching array, and the id is the last placeholder. updated_at = NOW() is set in the query, because the default only applies at insert.

### Why the pagination logic is shared
Default limit, the cap of 50 and the rejection of invalid values live in one helper (src/utils/pagination.js). The vehicles list and the shipments list both use it, so their limits and error handling cannot drift apart.

### Who can use these routes
Creating and changing a vehicle is admin only. Reading and listing are open to admin and dispatcher. Couriers do not get vehicle access in v1.0.

## Fleet and Dispatch API: Step 12, maintenance routes

### Why opening maintenance is one transaction
Opening maintenance creates a record and changes the vehicle's status to maintenance. If only one of them happened, the record and the vehicle would disagree: a vehicle shown as available while it is in the shop, or a status of maintenance with no record behind it. Both happen inside one transaction, so either both are saved or neither is.

### Why the vehicle is locked with FOR UPDATE
Two admins could open maintenance on the same vehicle at the same moment. Without a lock, both would read the status as available and both would pass the check. SELECT ... FOR UPDATE on the vehicle row makes the second request wait, then read the new status and get a 409. The database also has a partial unique index allowing only one open record per vehicle, so it would refuse the second record even if my code slipped, but the lock lets me return a clean 409 first.

### Why vehicle first, then the maintenance record
Completing a record needs both rows. If one request locked the record first and another locked the vehicle first, each could end up holding one lock while waiting for the other, and neither would ever finish (a deadlock). I always lock the vehicle first and the record second, in both routes, so two requests can only wait in line.

### Why an in_use vehicle returns 409, not 400
The request is well formed, so it is not bad input. It is refused because of the vehicle's current state, which is a conflict. Until assignments exist, the in_use status stands in for "has an active assignment", and dispatch must keep both in step.

### What completing a record changes
Completing sets the record to completed with serviced_at = NOW(), saves the optional cost (NUMERIC, not negative, at most two decimals) and next_due_at, and returns the vehicle to available. A record that is already completed returns 409 and changes nothing.

### Why a refused request writes nothing
Every check runs before any write, and the whole thing sits inside one transaction. If a check fails or the code throws, the transaction rolls back, so no record is written and no status is changed.

### Why a vehicle can have many records but one open one
Completed records are history and are never limited, so a vehicle keeps its full service record. Only one open record is allowed at a time, because a vehicle cannot be in the shop twice.

### How I tested race conditions
I sent two requests to open maintenance on the same available vehicle at the same moment. One returned 201 and the other 409, and the table held exactly one open record. The lock made the second request wait, read the new status, and fail the check.

## Fleet and Dispatch API: Step 13, assignments migration

### Why three partial unique indexes
An active assignment is one where completed_at IS NULL. A partial unique index on courier_id, one on vehicle_id and one on shipment_id, each limited to those rows, means the database itself refuses a second active assignment for the same courier, vehicle or shipment. My code will check first and return a clean 409, but two requests arriving at the same moment could both pass the check, so the index is the safety net that cannot be bypassed. Closed assignments are not limited, so a courier, a vehicle and a shipment keep their full history.

### Why completed_at decides whether an assignment is active
completed_at stays NULL while the assignment is active and is set by every event that ends it: unassigning, a delivered or failed attempt, or cancelling an assigned shipment. If an event forgot to set it, the courier, vehicle and shipment would stay locked by the indexes forever, and a failed shipment could never be reassigned. A re-attempt after failed creates a new row, because the old one is history.

### Why a CHECK on the two dates
CHECK (completed_at IS NULL OR completed_at >= assigned_at) stops an assignment from ending before it began, which would corrupt any report that measures how long deliveries take.

### Why TIMESTAMPTZ for both dates
Both columns store an exact moment, so ordering stays correct whichever environment runs the code. assigned_at is NOT NULL with a default of NOW(), and completed_at is nullable until the assignment finishes.

### Why RESTRICT on all three foreign keys
Assignment history is a record that should survive. RESTRICT makes the database refuse to delete a shipment, vehicle or user that an assignment points to. That matches my design: shipments are cancelled, vehicles are retired, and users are deactivated, never hard-deleted.

### What the database cannot enforce
A foreign key from courier_id to users only proves the user exists, not that the user's role is courier. I tested this by inserting an assignment for a dispatcher by hand, and the database accepted it. So the dispatch service checks, inside the same transaction, that the user's role is courier (and that the account is active) before inserting.

### Why assigned_by is not stored
shipment_events already records who changed the status and when, so storing the same fact in a second table would risk the two disagreeing. The courier and vehicle ids go in the event's note, so the history reads clearly on its own.

### How I tested the indexes one at a time
Each test changed only one of the three columns between two inserts, so the error named the one index I was testing, and a failure could not be passing for the wrong reason.

## Fleet and Dispatch API: Step 14, assigning and unassigning shipments

### Why assigning is one transaction with locks
Assigning checks the shipment, the vehicle and the courier, then writes an assignment, changes two statuses and logs an event. If any step failed halfway, the data would disagree: a vehicle in use with no assignment, or a shipment assigned to nobody. All of it sits inside one transaction, so either everything is saved or nothing is. The shipment and the vehicle rows are locked with FOR UPDATE, so two requests cannot both pass the same check.

### Why shipment first, then vehicle
Every dispatch route locks the shipment first and the vehicle second. The maintenance routes lock only the vehicle, so two requests can only wait in a line and never in a circle (a deadlock). The order is written as a comment at the top of the dispatch code.

### Why the code still catches unique violations
The courier row is not locked, so two requests for the same courier on different shipments can both pass my check before either commits. The partial unique index then refuses the second one. I catch error 23505 on the three index names (courier, vehicle and shipment) and return 409 instead of letting it become a 500, so the database is the final authority and the caller still gets a clear answer. In the same-courier race, one request returned 201 and the other 409.

### Why the courier is checked in code
A foreign key proves only that the user exists. Inside the transaction I check that the user's role is courier and that the account is active. A courier or vehicle id that does not exist returns 404, because the referenced resource cannot be found. A user who exists but is not an active courier returns 409, because the request is valid and conflicts with the requirement that dispatch goes to an active courier.

### Why a refused request writes nothing
Every check runs before any write, and everything sits in one transaction. A refusal returns 409 (or 404 or 400) without inserting a row or changing a status, and an error partway rolls everything back.

### What unassigning does
Unassigning is allowed only for an assigned shipment. It closes the active assignment with completed_at = NOW(), frees the vehicle, sets the shipment back to pending, and logs an event. The old assignment row stays as history, and a new assignment creates a new row.

### Why cancelling an assigned shipment closes its assignment
If a cancelled shipment's assignment stayed open (completed_at still NULL) and the vehicle stayed in use, the partial unique indexes would keep the courier and the vehicle locked, and nothing could free them. Cancelling therefore closes the assignment and frees the vehicle in the same transaction. Cancelling a pending shipment works as before.

### Why a failed shipment can be assigned again
A failed shipment can move to assigned, which creates a new assignment row, because the old one was closed when the delivery failed. The old row remains as history.

### What v1.0 cannot do yet
Nothing can mark a shipment delivered or failed until delivery attempts exist in v1.1. A vehicle assigned to a shipment that reaches in_transit stays in use until then.

### How I tested race conditions
I sent pairs of requests at the same moment. Two assigns for the same shipment, the same courier, or the same vehicle each returned one 201 and one 409, with a single open assignment. An assign against an open-maintenance request on the same vehicle returned one success and one 409, and the vehicle never ended up in use with an open maintenance record. An assign against a cancel of the same shipment ended in a consistent state either way.

## Fleet and Dispatch API: Step 15, courier routes

### Why couriers have their own route for assignments
GET /couriers/me/assignments reads the courier's id from req.user.id, which comes from the verified token, never from the URL or the body, so a courier cannot ask for someone else's list. It returns only what a courier needs (tracking number, status, receiver name and delivery address), with the active assignment first and then history, using the shared pagination helper. Sender details, other couriers' data and user columns are never returned.

### Why couriers cannot read shipments directly
GET /shipments, GET /shipments/:id and its events route stay closed to couriers (403). A courier's own route already shows what they need, and the full shipment record includes data a courier should not see.

### Which moves a courier may make
A courier can set picked_up and in_transit on a shipment with an active assignment to that courier. A courier cannot cancel (403), because cancelling is a staff decision. Moves the route does not handle (assigned, pending, delivered, failed) return 409, since delivered and failed will only come from delivery attempts in v1.1.

### Why someone else's shipment returns 404
If a courier got a 403 for someone else's shipment and a 404 for a missing one, the difference would tell them which shipment ids exist. A missing shipment, a pending one nobody holds, someone else's, and one whose assignment is closed all return the same 404 with the same body, so the courier learns nothing about shipments that are not theirs.

### Why the ownership check is inside the transaction, after the lock
The shipment row is locked first, and only then do I look for an active assignment to this courier. If I checked before locking, a dispatcher could unassign the shipment, or assign it to someone else, between my check and my update, and the courier would change a shipment that is no longer theirs. With the lock, the second request waits and then sees the true state.

### How I tested race conditions
I sent a courier's picked_up request and a dispatcher's unassign for the same shipment at the same moment. One succeeded and the other was refused ([409 or 404, whichever you saw]), and the shipment never ended up picked_up with a closed assignment. I also sent two identical picked_up requests from one courier: one returned 200 and the other 409, and only one event was written.

## Fleet and Dispatch API: Step 16, automated concurrency tests

### Why I wrote tests for the races
I proved the races by hand with two Postman tabs, but a hand test is gone the moment I change the code. These tests send pairs of requests at the same moment and run every time I run npm test, so if I remove a lock or an index later, the test fails before the mistake reaches production.

### Why a separate test database and a safety guard
The tests delete every row between runs. A mistyped connection string could wipe my development data or the live database. The test setup reads TEST_DATABASE_URL, refuses to run unless the database name contains "test", and sets DATABASE_URL to that value, so the app's own pool connects to the test database. I tested the guard by pointing it at a database without "test" in its name, and the setup threw before any row was deleted.

### Why the app is separate from the server
The Express app lives in its own file and is exported, and a small file starts it with app.listen. Supertest can then call the app directly without a real port, so tests do not clash with a running server. After the split, the dev server still starts, /health returns 200 and login works.

### Why each race is repeated
A race can pass by luck once. Each race test runs 5 times from clean data, so a missing lock is very likely to show up.

### What each race test asserts
It collects both responses and sorts the status codes, because I cannot predict which request wins. It checks the codes (one success and one 409) and then reads the database, to confirm there is exactly one open assignment, one event, or one open maintenance record, and that no vehicle is in use with an open maintenance record.

### Why the tests run one file at a time
All the tests share one database, so running files in parallel would let them delete each other's rows. The test script uses --runInBand.

### Proving that the tests can fail
A test that cannot fail proves nothing, because it would give false assurance that concurrent requests are safe. I removed FOR UPDATE from the assign route, and a race test failed. I restored it, dropped one partial unique index in the test database, and a race test failed again. I then undid both changes, and the broken versions were never committed.

### How stable the suite is
The full suite takes about 20 seconds and Jest exits on its own. I ran it five times in a row with the same result each time, so the suite is not flaky, and cleanup between tests works.

### What the test files contain
Only fake emails and a throwaway password. The JWT secret comes from the environment, and TEST_DATABASE_URL appears in .env.example as a name only.

### What these tests do not cover
They cover dispatch and maintenance races on one server and one database, using my local setup. They do not cover many app instances, a slow network, or Neon's pooled connections, so the live deployment is checked separately after I deploy.