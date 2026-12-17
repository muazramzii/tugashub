# TugasHub

A multi-tenant task and project management SaaS, built from scratch with **Node.js, Express, EJS and SQLite**.

Teams sign up, get their own workspace, invite members with a link, and run projects on kanban boards. They can discuss work in comments with @mentions, track progress on a calendar and in reports, and control who can do what with roles. Workspaces are on a **Free** plan or a **Pro** plan (RM29/month, simulated checkout) that unlocks reports, CSV export and unlimited usage.

## Features

### Work management
| Feature | What it does |
|---|---|
| Kanban boards | To do / In progress / Done columns with drag and drop, saved instantly. |
| Tasks | Title, description, priority, assignee, due date, labels. Overdue tasks are flagged. |
| Checklists | Break a task into steps; the card shows progress like `2/5`. |
| Subtasks | Tasks inside tasks, up to three levels deep. Each has its own assignee, due date and status; the parent card shows `1/3`. |
| Recurring tasks | Repeat daily, weekly or monthly. Mark one Done and the next is created automatically with the due date moved forward. |
| Attachments | Attach files to a task (5 MB each, 10 per task, a storage quota per plan). Images preview inline; everything else downloads. |
| Labels | Workspace-wide colour labels such as Bug or Design, managed by admins. |
| Board filters | Filter a board by text, assignee, label, priority or due date. |
| Search | One page to search every task, with filters, sorting and pagination. |
| Calendar | Month view of due dates, coloured by project, with an "only mine" toggle. |
| Calendar link | A private `.ics` link under Settings that puts your open tasks with due dates in Google, Apple or Outlook Calendar. Make a new link or turn it off at any time. |
| Archiving | Archive finished projects to hide them without deleting anything. |
| Guided tour | Every time you enter through the demo button, and when you sign up, a step-by-step walk through every part of the app, with Next, Back and Skip. Replay it from **Take a tour** in the menu. |
| Export and import | Download a project as JSON and import it into any workspace. Assignees are matched by email, labels by name. |

### Collaboration
| Feature | What it does |
|---|---|
| Comments | Discuss work on the task page. |
| @mentions | Type `@firstname`; the person is highlighted and notified. |
| Notifications | Bell with unread count for assignments, mentions, comments on your tasks, and completions. Optional email (assignments and mentions) and browser push alerts. |
| Activity log | Every change is recorded: per task, per project, and workspace-wide with day grouping. |
| Team chat | Real-time chat (Socket.IO): #general, one channel per project, and private direct messages. Typing indicator, online status, unread badges, @mentions. |
| Live board | When a teammate changes a board, everyone viewing it sees the update instantly. |
| Video meetings | Start a call for the team or a project; everyone is notified and a "Live" banner shows on the dashboard. The call runs on [Jitsi Meet](https://jitsi.org/) in a new tab. |
| Meeting minutes | Shared minutes on the meeting page, plus action items that become tasks on a board, assigned and linked back to the meeting. |

### Analytics and admin
| Feature | What it does |
|---|---|
| Dashboard | Open, in-progress, due-this-week and overdue counts, project progress, your tasks and recent activity. |
| Reports (Pro) | Completion rate, week-on-week change, average days to finish, tasks completed per week, workload per member, open work by priority, project health. Every chart has a table view. |
| CSV export (Pro) | Download any filtered task list. Cells are escaped so spreadsheets cannot run them as formulas. |
| Roles | Owner, Admin and Member, enforced on the server. See the table on the Team page. |
| Several workspaces | One account can belong to up to five workspaces and switch between them from the sidebar. Create one, or join another with an invite link. Leave a workspace, hand ownership to someone else, or delete a workspace you are alone in. |
| Your account | Change your password (every other device is logged out), log out other devices, or delete your account with your password. Never available on the shared demo account. |
| Billing | Free and Pro plans, usage bars, upgrade / downgrade, billing history. |

### Engineering
- **Multi-tenancy:** every query is scoped to the user's workspace.
- **Security:** bcrypt passwords, CSRF tokens on every form and API call, a limit on failed logins (5 per account or 30 in total from one address in 15 minutes), a "forgot password" email link (shown only when email is set up) that works once for an hour (only a hash of it is stored; the same answer whether or not the email has an account), signed HTTP-only cookies, HTML-escaped user content, CSV formula-injection protection.
- **Database migrations:** versioned with `PRAGMA user_version`, so existing databases upgrade automatically and safely.
- **Real-time:** Socket.IO pushes chat messages, presence, notifications and board changes. Sockets only receive; every change still goes through a checked HTTP route.
- **Installable app (PWA):** web app manifest, service worker with an offline page, and web-push notifications. The service worker caches only static files, never pages or API responses; CSS and JavaScript come from the network first, so a deploy shows up at once.
- **Safe uploads:** files are stored under random names, served only through an authenticated, workspace-checked route as downloads (images inline) with `nosniff` and a sandbox CSP, and removed when their task or project is deleted.
- **Hardened inputs:** project imports are validated and clamped field by field; push subscriptions are only accepted from the real push services, so a user cannot aim the server at internal URLs.
- **Automated tests:** 116 tests, mostly end-to-end, that boot the real app on a throwaway database (`npm test`), including migrations from an old database, multi-workspace isolation, uploads and push.
- **Accessible, responsive UI:** keyboard-usable controls, light and dark mode, works on phones, no JavaScript framework.

## Screenshots

Taken from the demo workspace (`npm run seed`), signed in as the owner. Light and dark mode both follow the system setting or a switch in the top bar.

<table>
  <tr>
    <td width="50%"><b>Landing page</b><br><img src="docs/screenshots/01-landing.png" alt="Landing page"></td>
    <td width="50%"><b>Dashboard</b>: counts, project progress, your tasks and a live meeting banner<br><img src="docs/screenshots/02-dashboard.png" alt="Dashboard"></td>
  </tr>
  <tr>
    <td><b>Kanban board</b>: drag and drop between columns, with filters<br><img src="docs/screenshots/03-board.png" alt="Kanban board"></td>
    <td><b>Task detail</b>: fields, labels, checklist, comments and history<br><img src="docs/screenshots/04-task.png" alt="Task detail"></td>
  </tr>
  <tr>
    <td><b>All tasks</b>: search every task with filters and sorting<br><img src="docs/screenshots/05-all-tasks.png" alt="All tasks"></td>
    <td><b>Calendar</b>: due dates by month, coloured by project<br><img src="docs/screenshots/06-calendar.png" alt="Calendar"></td>
  </tr>
  <tr>
    <td><b>Reports (Pro)</b>: completion, weekly trend, priority and workload<br><img src="docs/screenshots/07-reports.png" alt="Reports"></td>
    <td><b>Team chat</b>: channels, direct messages, presence and unread badges<br><img src="docs/screenshots/08-chat.png" alt="Team chat"></td>
  </tr>
  <tr>
    <td><b>Meetings</b>: start a call, see who is live, past meetings<br><img src="docs/screenshots/09-meetings.png" alt="Meetings"></td>
    <td><b>Meeting page</b>: shared minutes and action items that become tasks<br><img src="docs/screenshots/10-meeting.png" alt="Meeting minutes and action items"></td>
  </tr>
  <tr>
    <td><b>Notifications</b><br><img src="docs/screenshots/11-notifications.png" alt="Notifications"></td>
    <td><b>Activity log</b>: every change, grouped by day<br><img src="docs/screenshots/12-activity.png" alt="Activity log"></td>
  </tr>
  <tr>
    <td><b>Team</b>: members, roles and the invite link<br><img src="docs/screenshots/13-team.png" alt="Team"></td>
    <td><b>Billing</b>: Free and Pro plans, usage and history<br><img src="docs/screenshots/14-billing.png" alt="Billing"></td>
  </tr>
  <tr>
    <td><b>Dark mode</b>: the dashboard<br><img src="docs/screenshots/18-dark-mode.png" alt="Dashboard in dark mode"></td>
    <td><b>Dark mode</b>: a board<br><img src="docs/screenshots/19-dark-board.png" alt="Board in dark mode"></td>
  </tr>
  <tr>
    <td><b>Guided tour</b>: a walkthrough that starts for new accounts and demo visitors, and can be replayed from the sidebar<br><img src="docs/screenshots/20-tour.png" alt="Guided tour"></td>
    <td></td>
  </tr>
</table>

### On a phone

<table>
  <tr>
    <td width="33%"><b>Board</b><br><img src="docs/screenshots/15-mobile-board.png" alt="Board on a phone"></td>
    <td width="33%"><b>Chat</b><br><img src="docs/screenshots/16-mobile-chat.png" alt="Chat on a phone"></td>
    <td width="33%"><b>Conversation list</b><br><img src="docs/screenshots/17-mobile-chat-list.png" alt="Conversation list on a phone"></td>
  </tr>
</table>

## How it works

### 1. System architecture

The browser talks to one Node.js server in two ways: normal HTTP requests for pages and changes, and a WebSocket that the server uses to push live updates. All data lives in a single SQLite file.

```mermaid
flowchart TB
  subgraph Browser["Browser"]
    UI["Pages rendered by the server<br/>style.css"]
    JS["app.js and chat.js<br/>drag and drop, filters, chat"]
    SC["Socket.IO client"]
  end

  subgraph Server["Node.js server with Express"]
    MW["Middleware<br/>session, CSRF, login, roles, plan limits"]
    RO["Routes<br/>auth, projects, tasks, search, chat, team, billing"]
    SV["Services<br/>tasks, activity and notifications, chat"]
    VW["EJS views"]
    RT["realtime.js<br/>Socket.IO server"]
  end

  DB[("SQLite database<br/>data/app.db")]

  UI -- "HTTP GET and POST" --> MW
  JS -- "fetch with CSRF token" --> MW
  MW --> RO
  RO --> SV
  SV --> DB
  RO --> VW
  VW -- "HTML" --> UI
  SV -- "emit after commit" --> RT
  RT -- "WebSocket push" --> SC
  SC --> JS
```

### 2. User workflow

How a team uses TugasHub from sign-up to finished work.

```mermaid
flowchart TD
  START(["Visitor opens TugasHub"]) --> ACC{"Has an account?"}
  ACC -- "No" --> SIGNUP["Sign up"]
  ACC -- "Yes" --> LOGIN["Log in"]
  SIGNUP --> INV{"Opened an invite link?"}
  INV -- "Yes" --> JOIN["Join the team workspace as Member"]
  INV -- "No" --> CREATE["Create a new workspace as Owner<br/>Free plan with default labels"]
  JOIN --> DASH["Dashboard"]
  CREATE --> DASH
  LOGIN --> DASH

  DASH --> TEAM["Team page<br/>share invite link, set Admin or Member"]
  DASH --> PROJ["Create a project"]
  PROJ --> BOARD["Kanban board"]
  BOARD --> TASK["Add a task<br/>priority, assignee, due date, labels"]
  TASK --> WORK["Work on the task<br/>checklist, comments, @mentions"]
  WORK --> MOVE["Drag the card<br/>To do, then In progress, then Done"]
  MOVE --> LOG["Activity log and notifications<br/>teammates see the board update live"]

  DASH --> CHAT["Team chat<br/>general, project channels, direct messages"]
  DASH --> PLAN["Calendar and task search"]
  DASH --> PRO{"Workspace on Pro?"}
  PRO -- "Yes" --> REP["Reports, charts and CSV export"]
  PRO -- "No" --> BILL["Billing: upgrade to Pro"]
  BILL --> REP
  LOG --> ARCH["Archive the project when finished"]
```

### 3. Task lifecycle

Every task moves through three columns. Moving it, by dragging the card or editing its status, updates the board for everyone and is written to the activity log.

```mermaid
stateDiagram-v2
  state "To do" as todo
  state "In progress" as doing
  state "Done" as done

  [*] --> todo: Task created, assignee notified
  todo --> doing: Work started
  doing --> done: Completed, completion time saved, creator notified
  todo --> done: Completed
  done --> doing: Reopened, completion time cleared
  doing --> todo: Moved back
  done --> [*]: Task deleted or project archived
```

### 4. What happens on every change

Example: a member drags a card to another column. Every change in the app follows the same checks.

```mermaid
sequenceDiagram
  participant B as Browser
  participant M as Middleware
  participant R as Route
  participant D as SQLite
  participant S as Socket.IO

  B->>M: POST /tasks/42/move with session cookie and CSRF token
  M->>M: Load the user and workspace from the session
  M->>M: Reject the request if the CSRF token is wrong
  M->>R: Pass the request on
  R->>D: Find task 42 inside this user's workspace only
  alt Task belongs to another workspace
    R-->>B: 404 Not found
  else Allowed
    R->>D: One transaction: move task, log activity, create notifications
    R-->>B: 200 OK
    R->>S: Emit board changed, after the commit
    S-->>B: Teammates viewing the board reload it live
  end
```

### 5. Real-time chat

Messages are saved over HTTP, then pushed to everyone allowed to see them.

```mermaid
sequenceDiagram
  actor F as Farid
  participant S as Server
  participant D as SQLite
  actor A as Aina

  A->>S: Open the chat page, socket joins the channel room
  F->>S: Typing event over the socket
  S-->>A: Show "Farid is typing"
  F->>S: POST /chat/1/messages with CSRF token
  S->>D: Save the message and mark it read for Farid
  S->>D: Create a notification for each @mentioned member
  S-->>F: 201 Created with the rendered message
  S-->>A: New message appears instantly
  S-->>A: Bell and pop-up if Aina was mentioned
  Note over S,A: Members on other pages get an unread badge instead
```

### 6. Database design

```mermaid
erDiagram
  WORKSPACES ||--o{ USERS : "has members"
  WORKSPACES ||--o{ PROJECTS : owns
  WORKSPACES ||--o{ LABELS : defines
  WORKSPACES ||--o{ CHANNELS : has
  WORKSPACES ||--o{ ACTIVITY : logs
  WORKSPACES ||--o{ BILLING_EVENTS : records
  PROJECTS ||--o{ TASKS : contains
  PROJECTS |o--o| CHANNELS : "has chat"
  USERS |o--o{ TASKS : "assigned to"
  TASKS ||--o{ CHECKLIST_ITEMS : has
  TASKS ||--o{ COMMENTS : has
  TASKS ||--o{ TASK_LABELS : "tagged with"
  LABELS ||--o{ TASK_LABELS : "used by"
  USERS ||--o{ COMMENTS : writes
  USERS ||--o{ NOTIFICATIONS : receives
  CHANNELS ||--o{ MESSAGES : contains
  USERS ||--o{ MESSAGES : sends
  CHANNELS ||--o{ CHANNEL_READS : "read position"
  WORKSPACES ||--o{ MEETINGS : holds
  MEETINGS |o--o{ TASKS : "action items"
  USERS ||--o{ CHANNEL_READS : tracks

  WORKSPACES {
    int id PK
    string name
    string plan "free or pro"
    string invite_code
  }
  USERS {
    int id PK
    int workspace_id FK
    string email
    string role "owner, admin or member"
  }
  PROJECTS {
    int id PK
    int workspace_id FK
    string name
    datetime archived_at
  }
  TASKS {
    int id PK
    int project_id FK
    string status "todo, doing or done"
    string priority
    int assignee_id FK
    date due_date
    datetime completed_at
  }
  CHANNELS {
    int id PK
    string kind "general, project or direct"
    int project_id FK
    int user_a FK
    int user_b FK
  }
  MESSAGES {
    int id PK
    int channel_id FK
    int user_id FK
    string body
  }
  MEETINGS {
    int id PK
    int workspace_id FK
    int project_id FK
    string room "Jitsi room name"
    string notes "shared minutes"
    datetime ended_at
  }
```

## Requirements

- Node.js **22.13 or newer** (uses the built-in `node:sqlite` module, so there is no database server to install).
- Optional: a [Resend](https://resend.com) API key for email, and VAPID keys for browser push (see [Configuration](#configuration)).

## Configuration

Everything beyond `PORT`, `DB_PATH` and `SESSION_SECRET` is optional and switches a feature on. The full list is in the [Deploy](#deploy) section. With none of them set, the app runs with in-app notifications only.

## Run it

```bash
npm install
npm run seed     # optional: creates a demo workspace with 8 weeks of sample data
npm run dev      # starts on http://localhost:3000 and restarts on file changes
npm test         # runs the test suite
```

Use `npm start` instead of `npm run dev` to run without auto-restart. Set `PORT` to change the port.

### Demo accounts (created by `npm run seed`)

All use the password `password123`. The demo workspace is on the Pro plan.

| Email | Role |
|---|---|
| aina@demo.test | Owner |
| farid@demo.test | Admin |
| mei@demo.test | Member |
| daniel@demo.test | Member |
| nurul@demo.test | Member |

To reset all data back to the demo, run `npm run reset` (works while the server is running).

## Deploy

TugasHub needs a host that keeps a **server running** (for live chat) and gives it a **disk that survives restarts** (for the SQLite file). Serverless hosts such as Vercel or Netlify do not fit. [Railway](https://railway.com) does, and deploys straight from GitHub.

### Railway

1. Create a project from this GitHub repository. Railway detects Node and runs `npm start`.
2. Add a **volume** to the service, mounted at `/data`.
3. Set these variables:

   | Variable | Value | Why |
   |---|---|---|
   | `NODE_ENV` | `production` | Trusts the HTTPS proxy and sends the login cookie over HTTPS only |
   | `DB_PATH` | `/data/app.db` | Keeps the database on the volume |
   | `SESSION_SECRET` | a long random string | Keeps people logged in across redeploys |
   | `SEED_DEMO` | `1` (optional) | Fills an empty database with the demo team on first start |
   | `JITSI_URL` | e.g. `https://meet.jit.si` (optional) | Jitsi server for video meetings. Defaults to the public meet.jit.si |
   | `DEMO_LOGIN` | `1` (optional) | Shows a "Try the live demo" button that signs visitors in as the demo owner. Needs `SEED_DEMO=1` or `npm run seed` first |
   | `DEMO_RESET_HOURS` | e.g. `24` (optional) | With `SEED_DEMO=1`, rebuilds the demo workspace at start-up and then every N hours, so visitors' edits do not pile up. Real workspaces are never touched |
   | `APP_URL` | e.g. `https://tugashub.example.com` (optional) | Used for links in emails. Required in production for "forgot password" links |
   | `RESEND_API_KEY`, `MAIL_FROM` | optional | Turns on email: notifications and "forgot password". `MAIL_FROM` must use a domain verified in Resend |
   | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | optional | Turns on browser push. Create the keys with `npx web-push generate-vapid-keys` |
   | `UPLOAD_DIR` | optional | Where attachments are stored. Defaults to an `uploads` folder next to the database, so it lands on the volume |

4. Set the health check path to `/health`.
5. Generate a domain, or add your own (below).

Every push to `main` redeploys. The data, including attachments, stays on the volume.

Run **one instance only**: SQLite is a single file, so do not add replicas.

### Custom domain on Cloudflare

1. In Railway, open the service **Settings → Networking → Custom Domain** and enter e.g. `tugashub.example.com`. Railway shows a CNAME target.
2. In Cloudflare **DNS**, add a `CNAME` record: name `tugashub`, target the value from Railway. Add any TXT record Railway asks for.
3. In Cloudflare **SSL/TLS**, set the mode to **Full**. "Flexible" causes a redirect loop.

WebSockets work through Cloudflare without extra settings.

### Backup for demo day: Cloudflare Tunnel

Runs the app on your own laptop and gives it a public HTTPS address on your domain. The link only works while the laptop and the app are running.

```bash
cloudflared tunnel login
cloudflared tunnel create tugashub
cloudflared tunnel route dns tugashub demo.example.com
cloudflared tunnel run --url http://localhost:3000 tugashub
```

> The demo password is public in this README. On a live site anyone can log in as the demo owner, so treat the demo workspace as a sandbox and run `npm run reset` (or redeploy with a fresh volume) when needed. Email addresses on the reserved `.test` domain can never be registered or emailed.

## Project structure

```
src/
  server.js              Starts the HTTP server (auto-seeds when SEED_DEMO=1)
  mailer.js              Email through Resend (a no-op without a key)
  push.js                Web push, with a whitelist of real push-service hosts
  upload.js              Multipart parsing (logged-in users only)
  app.js                 Express app: sessions, view helpers, route mounting
  db.js                  SQLite connection and versioned migrations
  plans.js               Free / Pro plan limits and features
  permissions.js         Owner / Admin / Member rules
  middleware.js          Auth, roles, plan gates, flash messages, CSRF
  icons.js               Inline SVG icons
  seed.js                Demo data
  services/
    tasks.js             Shared task search/filter engine, moving tasks between columns
    activity.js          Activity log, notifications (bell, email, push), @mention parsing and rendering
    attachments.js       Storing, serving and removing uploaded files
    projectio.js         Project export and import (JSON)
    account.js           Log out other devices, leave or delete a workspace, delete an account
    login-limit.js       Limit on failed logins and reset requests
    password-reset.js    Single-use "forgot password" links
    ics.js               Writes the calendar link's .ics file
  routes/
    auth.js              Sign up (incl. invite links), log in, log out, forgot password
    calendar-feed.js     The private .ics calendar link (no login, secret token)
    projects.js          Dashboard, projects, boards, archiving
    tasks.js             Task page, edits, drag-and-drop API, checklist, comments
    views.js             Search, CSV export, calendar, reports
    feed.js              Notifications and activity log
    workspace.js         Team and roles, billing, settings, labels
    workspaces.js        Switching, creating and joining workspaces
    push.js              Push subscriptions and notification preferences
views/                   EJS templates (partials/ holds the shell and shared pieces)
public/
  css/style.css          All styling, light and dark mode
  js/app.js              Drag and drop, filters, dialogs, mention chips, chart tooltips
  js/pwa.js              Service worker registration and the push switch
  sw.js, manifest.webmanifest, offline.html, icons/   Installable app files
test/*.test.js           End-to-end tests (helpers/ holds the shared test browser)
data/                    SQLite database and session secret (created at runtime, git-ignored)
```

## Database schema

```
workspaces      (id, name, plan, invite_code, created_at)
users           (id, workspace_id, name, email, password_hash, role, created_at,
                 last_login_at, email_notify, session_version, calendar_token)
                                                     -- one row per workspace membership;
                                                     -- rows sharing an email are one person
projects        (id, workspace_id, name, description, color, archived_at, created_at)
tasks           (id, project_id, title, description, status, priority, assignee_id,
                 created_by, due_date, position, completed_at, meeting_id, created_at,
                 recurrence, recurred, parent_id)    -- parent_id makes a subtask
labels          (id, workspace_id, name, color)
task_labels     (task_id, label_id)
checklist_items (id, task_id, text, done, position, created_at)
comments        (id, task_id, user_id, body, created_at)
activity        (id, workspace_id, user_id, project_id, task_id, action, summary, created_at)
notifications   (id, user_id, actor_id, task_id, kind, message, url, read_at, created_at)
billing_events  (id, workspace_id, action, plan, amount, created_at)
channels        (id, workspace_id, kind, name, project_id, user_a, user_b, created_at)
messages        (id, channel_id, user_id, body, created_at)
channel_reads   (user_id, channel_id, last_read_id)
meetings        (id, workspace_id, project_id, title, room, started_by, notes,
                 notes_updated_by, notes_updated_at, created_at, ended_at)
attachments     (id, task_id, user_id, filename, stored_name, size, created_at)
push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at)
password_resets (id, email, token_hash, created_at, expires_at)   -- only a hash of the link token
```

Deleting a workspace, project or task cascades to its children. Removing a member leaves their tasks unassigned and keeps their comments and history.

## Notes and limits

- Payments are **simulated**: upgrading records a billing event but charges nothing. A real version would use a payment provider such as Stripe or Billplz.
- Invites work by link only. Email notifications need a Resend key; without one, notifications stay in the app (and push, if enabled).
- A person's name and password are shared across their workspaces, but each workspace keeps its own role, notifications and display name.
- Subtasks count towards workspace totals (workload, calendar, search) but not towards a project's progress bar, which counts top-level tasks.
- Project export leaves out comments, history and attachments.
- Attachments are not virus-scanned.
