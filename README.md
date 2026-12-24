# CourseHub — Backend API

REST API server for **CourseHub**, an online learning platform. Built with Express and MongoDB, it handles course management, enrollments, Stripe payments, instructor applications, and role-based administration. Authentication is verified via JWTs issued by the Next.js frontend's Better Auth instance.

## API Base URL

```

```
 client:https://project-client-flax.vercel.app/
 server:https://project-server-tan.vercel.app/
```
```

## Tech Stack

| Layer         | Technology                                  |
| ------------- | ------------------------------------------- |
| Runtime       | Node.js (ES modules)                        |
| Framework     | Express 5                                   |
| Database      | MongoDB (native driver, `mongodb`)          |
| Auth          | JWT verification via `jose` + remote JWKS   |
| Payments      | Stripe Checkout (`stripe`)                  |
| Env           | `dotenv`                                    |

## Project Structure

```
index.js          # Single-file Express app: middleware, routes, MongoDB setup
package.json
.env              # Environment variables (not committed)
```

## Database

Database: `CourseHub`

| Collection    | Purpose                                                        |
| ------------- | -------------------------------------------------------------- |
| `user`        | Better Auth users; `role` (`student`/`instructor`/`admin`), `isBlocked`, `instructorRequest*` fields |
| `courses`     | Course docs: `title`, `description`, `category`, `level`, `price`, `duration`, `thumbnail`, `instructorId`, `instructorName`, `instructorEmail`, `createdAt`, `updatedAt` |
| `enrollments` | `{ studentId, courseId, instructorId, amount, status, payment: { gateway, intentId, status, paidAt }, createdAt, updatedAt }` — unique index on `(studentId, courseId)` |

## Authentication & Authorization

- `verifyToken` — validates the `Authorization: Bearer <jwt>` header against the client's JWKS (`{CLIENT_URL}/api/auth/jwks`), loads the user from MongoDB, and attaches `req.user` (`id`, `name`, `email`, `role`, `isBlocked`). Blocked users pass authentication but are rejected by `verifyRole`.
- `verifyRole(...roles)` — returns `403` for wrong roles **and** for blocked accounts (`403 User is blocked`).
- Public endpoints require no token; `GET /courses/:id` requires a valid token but allows any role.

## API Endpoints

### Courses

| Method   | Endpoint              | Access      | Description                                   |
| -------- | --------------------- | ----------- | --------------------------------------------- |
| POST     | `/courses`            | instructor  | Create a course                               |
| GET      | `/courses`            | public      | List courses (search, category, level, sort, pagination) |
| GET      | `/courses/:id`        | any auth    | Get a single course                           |
| PATCH    | `/courses/:id`        | instructor  | Update own course (ownership verified)        |
| DELETE   | `/courses/:id`        | admin       | Delete a course                               |

### Enrollments & Payments

| Method   | Endpoint                              | Access   | Description                                            |
| -------- | ------------------------------------- | -------- | ------------------------------------------------------ |
| GET      | `/enrollments`                        | student  | Student's own enrollments                              |
| GET      | `/instructor/students`                | instructor | Students enrolled in the instructor's courses (with student + course details) |
| GET      | `/admin/enrollments`                  | admin    | All enrollments incl. payment info                     |
| POST     | `/payments/create-checkout-session`   | student  | Create Stripe Checkout session for a course            |
| POST     | `/payments/verify-checkout-session`   | student  | Verify completed session, upsert enrollment            |

### Instructor Requests

| Method   | Endpoint                     | Access    | Description                                  |
| -------- | ---------------------------- | --------- | -------------------------------------------- |
| POST     | `/instructor-requests`       | student   | Submit request to become an instructor       |
| GET      | `/instructor-requests`       | student*  | Student: own request; admin: all requests    |
| DELETE   | `/instructor-requests`       | student   | Cancel own pending request (`$unset`)        |
| PATCH    | `/instructor-requests/:id`   | admin     | Approve/reject (approve sets role=instructor)|

### User Management

| Method   | Endpoint                | Access | Description                                  |
| -------- | ----------------------- | ------ | -------------------------------------------- |
| GET      | `/users`                | admin  | All users                                    |
| PATCH    | `/users/:id/role`       | admin  | Change role (`student`/`instructor`/`admin`) |
| PATCH    | `/users/:id/status`     | admin  | Block/unblock (`isBlocked: true/false`)      |

\* Blocked accounts receive `403` on all role-protected endpoints.

## Response Format

Success: `{ "success": true, "data": ..., "message": "..." }`
Error: `{ "success": false, "message": "..." }` with appropriate HTTP status (`400`, `401`, `403`, `404`, `409`, `500`).

## Environment Variables

Create a `.env` file:

```env
# MongoDB
MONGODB_URI=mongodb://your-mongodb-uri

# Stripe
STRIPE_SECRET_KEY=sk_test_your_key

# Frontend URL — used as JWT issuer/audience and Stripe redirect base
CLIENT_URL=http://localhost:3000
# (fallbacks: BETTER_AUTH_URL, default http://localhost:3000)
```

> Never commit real credentials. Use placeholders or a `.env` ignored by git.

## Installation & Run

```bash
npm install
npm start        # or: node index.js  →  http://localhost:5000
```

Requires the Next.js frontend running so JWKS (`/api/auth/jwks`) is reachable at `CLIENT_URL`.

## Role Flow

1. Student registers → role `student`.
2. Student requests instructor → `instructorRequestStatus: pending`.
3. Admin approves → role becomes `instructor`, status `approved`.
4. Admin can block/unblock any account via `isBlocked`; blocked users keep their session but all protected APIs return `403`.
