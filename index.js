import express from 'express';
import cors from 'cors';
import 'dotenv/config'
import { MongoClient, ObjectId } from 'mongodb';
import Stripe from 'stripe';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import e from 'express';

// Stripe is only ever used on the backend with the secret key.
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

// The Next.js client hosts Better Auth (JWT issuer, audience and JWKS).
const clientUrl = (
  process.env.CLIENT_URL ||
  process.env.BETTER_AUTH_URL ||
  'http://localhost:3000'
).replace(/\/$/, '');
const jwks = createRemoteJWKSet(new URL(`${clientUrl}/api/auth/jwks`));


//create an instance of the Express application
const app = express();
const port = 5000;
//middleware to allow cross-origin requests
 app.use(cors());
app.use(express.json());


// connect to MongoDB

const client = new MongoClient(process.env.MONGODB_URI);
export async function connectToMongoDB() {
  try {
    await client.connect();
    console.log("You successfully connected to MongoDB!aa");
    return client;
  } catch (err) {
    console.dir(err);
  }
}


  const clientInstance = await connectToMongoDB();
  const db = clientInstance.db('CourseHub');
  const coursesCollection = db.collection('courses');
  const usersCollection = db.collection('user');
  const enrollmentsCollection = db.collection('enrollments');

  await enrollmentsCollection.createIndex(
    { studentId: 1, courseId: 1 },
    { unique: true }
  );

// Verify the Better Auth JWT and load the current user from the database.
async function verifyToken(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length).trim()
      : '';

    if (!token) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required'
      });
    }

    const { payload } = await jwtVerify(token, jwks, {
      issuer: clientUrl,
      audience: clientUrl
    });

    if (!payload.sub) {
      return res.status(401).json({
        success: false,
        message: 'Invalid token'
      });
    }

    const userId = ObjectId.isValid(payload.sub)
      ? new ObjectId(payload.sub)
      : payload.sub;
    const user = await usersCollection.findOne({ _id: userId });

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'User not found'
      });
    }

    req.user = {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      role: user.role,
      isBlocked: Boolean(user.banned || user.isBlocked)
    };

    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: 'Invalid or expired token'
    });
  }
}

// Allow only users with one of the given roles.
function verifyRole(...roles) {
  return (req, res, next) => {
    if (req.user?.isBlocked) {
      return res.status(403).json({
        success: false,
        message: 'User is blocked'
      });
    }

    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to perform this action'
      });
    }

    next();
  };
}

app.get('/', (req, res) => {
  res.send('Hello World!');
});
// Create a new course instructor
app.post('/courses',verifyToken, verifyRole('instructor'), async (req, res) => {
  const course = {
    ...req.body,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const result = await coursesCollection.insertOne(course);
  res.send(result);
});
// Get all courses public
app.get('/courses', async (req, res) => {
  try {
    const {
      search = '',
      category,
      level,
      sortBy = 'createdAt',
      order = 'desc',
      page = 1,
      limit = 10
    } = req.query;

    // Search
    const query = {};
    const trimmedSearch = String(search).trim();

    if (trimmedSearch) {
      // Escape special characters so the search text is treated as plain text
      const safeSearch = trimmedSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      query.$or = [
        { title: { $regex: safeSearch, $options: 'i' } },
        { description: { $regex: safeSearch, $options: 'i' } }
      ];
    }

    // Filtering
    if (category) {
      query.category = category;
    }

    if (level) {
      query.level = level;
    }

    // Pagination
    const currentPage = Math.max(1, parseInt(page) || 1);
    const itemsPerPage = Math.min(50, Math.max(1, parseInt(limit) || 10));
    const skip = (currentPage - 1) * itemsPerPage;

    // Sorting
    const allowedSortFields = ['title', 'price', 'createdAt'];
    const sortField = allowedSortFields.includes(sortBy)
      ? sortBy
      : 'createdAt';

    const sortOrder = order === 'asc' ? 1 : -1;
    const sortQuery = sortField === 'createdAt'
      ? { createdAt: sortOrder, _id: sortOrder }
      : { [sortField]: sortOrder };

    // Database Query
    const courses = await coursesCollection
      .find(query)
      .sort(sortQuery)
      .skip(skip)
      .limit(itemsPerPage)
      .toArray();

    const totalCourses = await coursesCollection.countDocuments(query);

    // Categories available for the public filter
    const categories = (await coursesCollection.distinct('category'))
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));

    res.send({
      success: true,
      data: courses,
      pagination: {
        currentPage,
        itemsPerPage,
        totalCourses,
        totalPages: Math.ceil(totalCourses / itemsPerPage)
      },
      categories
    });

  } catch (error) {
    res.status(500).send({
      success: false,
      message: 'Failed to fetch courses'
    });
  }
});

// Get a single course by ID
app.get('/courses/:id',verifyToken, async (req, res) => {
  const id = req.params.id;

  try {
    if (!ObjectId.isValid(id)) {
      return res.status(404).json({
        success: false,
        message: 'Course not found'
      });
    }

    const course = await coursesCollection.findOne({ _id: new ObjectId(id) });

    if (!course) {
      return res.status(404).json({
        success: false,
        message: 'Course not found'
      });
    }

    res.send(course);
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch course'
    });
  }
});

// Update a course (instructor owner only)
app.patch('/courses/:id', verifyToken, verifyRole('instructor'), async (req, res) => {
  try {
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(404).json({
        success: false,
        message: 'Course not found'
      });
    }

    const course = await coursesCollection.findOne({
      _id: new ObjectId(id)
    });

    if (!course) {
      return res.status(404).json({
        success: false,
        message: 'Course not found'
      });
    }

    if (String(course.instructorId) !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: 'You can only update your own courses'
      });
    }

    const editableFields = [
      'title',
      'description',
      'category',
      'level',
      'price',
      'duration',
      'thumbnail'
    ];

    const updates = {};
    for (const field of editableFields) {
      if (req.body && req.body[field] !== undefined) {
        updates[field] = req.body[field];
      }
    }
    updates.updatedAt = new Date();

    const result = await coursesCollection.findOneAndUpdate(
      { _id: new ObjectId(id) },
      { $set: updates },
      { returnDocument: 'after' }
    );

    const updatedCourse = result?.value ?? result;

    return res.status(200).json({
      success: true,
      message: 'Course updated successfully',
      data: updatedCourse
    });
  } catch (error) {
    console.error('Failed to update course:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to update course'
    });
  }
});

// Delete a course (admin only)
app.delete('/courses/:id', verifyToken, verifyRole('admin'), async (req, res) => {
  try {
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(404).json({
        success: false,
        message: 'Course not found'
      });
    }

    const course = await coursesCollection.findOne({
      _id: new ObjectId(id)
    });

    if (!course) {
      return res.status(404).json({
        success: false,
        message: 'Course not found'
      });
    }

    await coursesCollection.deleteOne({ _id: new ObjectId(id) });

    return res.status(200).json({
      success: true,
      message: 'Course deleted successfully'
    });
  } catch (error) {
    console.error('Failed to delete course:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to delete course'
    });
  }
});
// get all enrollaments for a student
app.get('/enrollments', verifyToken, verifyRole('student'), async (req, res) => {
  try {
    const studentId = req.user.id;

    const enrollments = await enrollmentsCollection
      .find({ studentId })
      .toArray();

    res.status(200).json({
      success: true,
      data: enrollments
    });
  } catch (error) {
    console.error('Failed to fetch enrollments:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch enrollments'
    });
  }
});

// Get students enrolled in the logged-in instructor's courses
app.get('/instructor/students', verifyToken, verifyRole('instructor'), async (req, res) => {
  try {
    const courses = await coursesCollection
      .find(
        { instructorId: req.user.id },
        { projection: { title: 1 } }
      )
      .toArray();

    if (courses.length === 0) {
      return res.status(200).json({
        success: true,
        count: 0,
        data: []
      });
    }

    const courseIds = courses.map((course) => course._id);
    const courseTitles = new Map(
      courses.map((course) => [course._id.toString(), course.title])
    );

    const enrollments = await enrollmentsCollection
      .find({ courseId: { $in: courseIds } })
      .sort({ createdAt: -1 })
      .toArray();

    const studentIds = [
      ...new Set(
        enrollments
          .map((item) => item.studentId)
          .filter((id) => typeof id === 'string' && ObjectId.isValid(id))
          .map((id) => new ObjectId(id))
      )
    ];

    const students = await usersCollection
      .find(
        { _id: { $in: studentIds } },
        { projection: { name: 1, email: 1 } }
      )
      .toArray();

    const studentMap = new Map(
      students.map((student) => [
        student._id.toString(),
        { name: student.name, email: student.email }
      ])
    );

    const data = enrollments.map((item) => ({
      ...item,
      courseTitle:
        courseTitles.get(String(item.courseId?._id || item.courseId)) ||
        null,
      student: studentMap.get(String(item.studentId)) || null
    }));

    return res.status(200).json({
      success: true,
      count: data.length,
      data
    });
  } catch (error) {
    console.error('Failed to fetch instructor students:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch students'
    });
  }
});

// Get all enrollments with payment info (admin only)
app.get('/admin/enrollments', verifyToken, verifyRole('admin'), async (req, res) => {
  try {
    const enrollments = await enrollmentsCollection
      .find({})
      .sort({ createdAt: -1 })
      .toArray();

    res.status(200).json({
      success: true,
      count: enrollments.length,
      data: enrollments
    });
  } catch (error) {
    console.error('Failed to fetch all enrollments:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch enrollments'
    });
  }
});





// Create a Stripe Checkout Session for a course using its database price
app.post('/payments/create-checkout-session', verifyToken, verifyRole('student'), async (req, res) => {
  try {
    const { courseId } = req.body || {};

    if (typeof courseId !== 'string' || !ObjectId.isValid(courseId)) {
      return res.status(400).json({
        success: false,
        message: 'A valid courseId is required'
      });
    }

    const course = await coursesCollection.findOne({
      _id: new ObjectId(courseId)
    });

    if (!course) {
      return res.status(404).json({
        success: false,
        message: 'Course not found'
      });
    }

    if (!course.title || !course.instructorId) {
      return res.status(400).json({
        success: false,
        message: 'Course is missing required information'
      });
    }

    const price = Number(course.price);

    if (!Number.isFinite(price) || price <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Course does not have a valid price'
      });
    }

    const unitAmount = Math.round(price * 100);

    if (unitAmount < 1) {
      return res.status(400).json({
        success: false,
        message: 'Course does not have a valid price'
      });
    }

    const student = req.user;
    const courseIdString = course._id.toString();

    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      adaptive_pricing: { enabled: false },
      line_items: [
        {
          price_data: {
            currency: 'usd',
            product_data: {
              name: course.title
            },
            unit_amount: unitAmount
          },
          quantity: 1
        }
      ],
      customer_email: student.email,
      metadata: {
        courseId: courseIdString,
        studentId: student.id,
        instructorId: String(course.instructorId),
        instructorEmail: String(course.instructorEmail || '')
      },
      success_url: `${clientUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}&courseId=${encodeURIComponent(courseIdString)}`,
      cancel_url: `${clientUrl}/payment/cancel?courseId=${encodeURIComponent(courseIdString)}`
    });

    return res.status(200).json({
      success: true,
      data: {
        url: session.url,
        sessionId: session.id
      }
    });
  } catch (error) {
    console.error('Failed to create checkout session:', error);

    const statusCode =
      Number.isInteger(error?.statusCode) &&
      error.statusCode >= 400 &&
      error.statusCode < 600
        ? error.statusCode
        : 500;

    return res.status(statusCode).json({
      success: false,
      message: 'Failed to create checkout session'
    });
  }
});

const REQUEST_STATUSES = ['pending', 'approved', 'rejected'];

// Student requests to become an instructor
app.post('/instructor-requests', verifyToken, verifyRole('student'), async (req, res) => {
  try {
    const studentId = new ObjectId(req.user.id);

    const existing = await usersCollection.findOne(
      { _id: studentId, instructorRequestStatus: { $in: ['pending', 'approved'] } },
      { projection: { instructorRequestStatus: 1 } }
    );

    if (existing?.instructorRequestStatus === 'approved') {
      return res.status(409).json({
        success: false,
        message: 'You are already an instructor'
      });
    }

    if (existing) {
      return res.status(409).json({
        success: false,
        message: 'You already have a pending instructor request'
      });
    }

    const now = new Date();

    const result = await usersCollection.findOneAndUpdate(
      { _id: studentId },
      {
        $set: {
          instructorRequestStatus: 'pending',
          instructorRequest: {
            status: 'pending',
            requestedAt: now,
            updatedAt: now
          },
          updatedAt: now
        }
      },
      { returnDocument: 'after' }
    );

    const user = result?.value ?? result;

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Instructor request submitted',
      data: user
    });
  } catch (error) {
    console.error('Failed to create instructor request:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to submit instructor request'
    });
  }
});

// Get instructor requests (student or admin)
app.get('/instructor-requests', verifyToken, async (req, res) => {
  try {
    if (req.user.isBlocked) {
      return res.status(403).json({
        success: false,
        message: 'User is blocked'
      });
    }

    if (req.user.role === 'student') {
      const user = await usersCollection.findOne({
        _id: new ObjectId(req.user.id)
      });

      if (!user?.instructorRequestStatus) {
        return res.status(404).json({
          success: false,
          message: 'Instructor request not found'
        });
      }

      return res.status(200).json({
        success: true,
        data: user
      });
    }

    if (req.user.role === 'admin') {
      const requests = await usersCollection
        .find({ instructorRequestStatus: { $in: REQUEST_STATUSES } })
        .sort({ 'instructorRequest.requestedAt': -1, updatedAt: -1 })
        .toArray();

      return res.status(200).json({
        success: true,
        count: requests.length,
        data: requests
      });
    }

    return res.status(403).json({
      success: false,
      message: 'You do not have permission to perform this action'
    });
  } catch (error) {
    console.error('Failed to fetch instructor requests:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch instructor requests'
    });
  }
});

// Cancel own instructor request (student only)
app.delete('/instructor-requests', verifyToken, verifyRole('student'), async (req, res) => {
  try {
    const result = await usersCollection.findOneAndUpdate(
      {
        _id: new ObjectId(req.user.id),
        instructorRequestStatus: 'pending'
      },
      {
        $unset: {
          instructorRequest: '',
          instructorRequestStatus: ''
        },
        $set: { updatedAt: new Date() }
      },
      { returnDocument: 'after' }
    );

    const user = result?.value ?? result;

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'No pending instructor request found'
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Instructor request cancelled',
      data: user
    });
  } catch (error) {
    console.error('Failed to cancel instructor request:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to cancel instructor request'
    });
  }
});

// Update instructor request status (admin only)
app.patch('/instructor-requests/:id', verifyToken, verifyRole('admin'), async (req, res) => {
  try {
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'A valid request ID is required'
      });
    }

    const requestedStatus = String(
      (req.body && (req.body.status || req.body.action || req.body.decision)) || ''
    ).toLowerCase();

    let newStatus;

    if (['approve', 'approved'].includes(requestedStatus)) {
      newStatus = 'approved';
    } else if (['reject', 'rejected'].includes(requestedStatus)) {
      newStatus = 'rejected';
    } else {
      return res.status(400).json({
        success: false,
        message: 'Status must be approved or rejected'
      });
    }

    const now = new Date();
    const reason =
      newStatus === 'rejected' && req.body && typeof req.body.reason === 'string'
        ? req.body.reason
        : null;

    const update = {
      $set: {
        instructorRequestStatus: newStatus,
        'instructorRequest.status': newStatus,
        'instructorRequest.updatedAt': now,
        'instructorRequest.reviewedAt': now,
        'instructorRequest.reviewedBy': req.user.id,
        updatedAt: now
      }
    };

    if (newStatus === 'approved') {
      update.$set.role = 'instructor';
    } else {
      update.$set.role = 'student';
    }

    if (reason) {
      update.$set['instructorRequest.rejectionReason'] = reason;
    }

    const result = await usersCollection.findOneAndUpdate(
      { _id: new ObjectId(id), instructorRequestStatus: 'pending' },
      update,
      { returnDocument: 'after' }
    );

    const user = result?.value ?? result;

    if (!user) {
      const existing = await usersCollection.findOne({ _id: new ObjectId(id) });

      if (!existing || !existing.instructorRequestStatus) {
        return res.status(404).json({
          success: false,
          message: 'Instructor request not found'
        });
      }

      return res.status(409).json({
        success: false,
        message: 'Only pending instructor requests can be updated'
      });
    }

    return res.status(200).json({
      success: true,
      message: newStatus === 'approved'
        ? 'Instructor request approved'
        : 'Instructor request rejected',
      data: user
    });
  } catch (error) {
    console.error('Failed to update instructor request:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to update instructor request'
    });
  }
});

// Verify a completed Stripe Checkout Session and save the enrollment
app.post('/payments/verify-checkout-session', verifyToken, verifyRole('student'), async (req, res) => {
  try {
    const { sessionId } = req.body || {};

    if (typeof sessionId !== 'string' || !sessionId.trim().startsWith('cs_')) {
      return res.status(400).json({
        success: false,
        message: 'A valid checkout session ID is required'
      });
    }

    let session;

    try {
      session = await stripe.checkout.sessions.retrieve(sessionId.trim());
    } catch (error) {
      if (error?.statusCode === 404) {
        return res.status(404).json({
          success: false,
          message: 'Checkout session not found'
        });
      }

      throw error;
    }

    if (session.mode !== 'payment') {
      return res.status(400).json({
        success: false,
        message: 'Invalid checkout session'
      });
    }

    if (session.status !== 'complete' || session.payment_status !== 'paid') {
      return res.status(400).json({
        success: false,
        message: 'Payment has not been completed'
      });
    }

    const metadata = session.metadata || {};
    const sessionCourseId = metadata.courseId;
    const sessionStudentId = metadata.studentId;

    if (
      typeof sessionCourseId !== 'string' ||
      !ObjectId.isValid(sessionCourseId)
    ) {
      return res.status(400).json({
        success: false,
        message: 'Checkout session is missing course information'
      });
    }

    if (sessionStudentId !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: 'Checkout session does not belong to this student'
      });
    }

    const course = await coursesCollection.findOne({
      _id: new ObjectId(sessionCourseId)
    });

    if (!course) {
      return res.status(404).json({
        success: false,
        message: 'Course not found'
      });
    }

    const price = Number(course.price);
    const expectedAmount = Math.round(price * 100);

    if (
      !Number.isFinite(price) ||
      price <= 0 ||
      expectedAmount < 1 ||
      session.amount_total !== expectedAmount ||
      String(session.currency).toLowerCase() !== 'usd'
    ) {
      return res.status(400).json({
        success: false,
        message: 'Payment amount does not match the course price'
      });
    }

    const enrollmentFilter = {
      studentId: req.user.id,
      courseId: course._id
    };

    const existingEnrollment = await enrollmentsCollection.findOne(
      enrollmentFilter
    );

    if (
      existingEnrollment &&
      (existingEnrollment.status === 'paid' ||
        existingEnrollment.status === 'completed')
    ) {
      return res.status(200).json({
        success: true,
        message: 'Course enrollment is already confirmed',
        data: {
          enrollment: existingEnrollment,
          alreadyVerified: true
        }
      });
    }

    const now = new Date();
    const paymentIntentId =
      typeof session.payment_intent === 'string'
        ? session.payment_intent
        : session.payment_intent?.id || null;
    const enrollmentUpdate = {
      $set: {
        instructorId: String(course.instructorId),
        amount: price,
        status: 'paid',
        payment: {
          gateway: 'stripe',
          intentId: paymentIntentId,
          status: 'succeeded',
          paidAt: now
        },
        updatedAt: now
      },
      $setOnInsert: {
        studentId: req.user.id,
        courseId: course._id,
        createdAt: now
      }
    };

    let enrollment;

    try {
      const result = await enrollmentsCollection.findOneAndUpdate(
        enrollmentFilter,
        enrollmentUpdate,
        { upsert: true, returnDocument: 'after' }
      );
      enrollment = result?.value ?? result;
    } catch (error) {
      if (error?.code !== 11000) {
        throw error;
      }

      const existingAfterRace = await enrollmentsCollection.findOne(
        enrollmentFilter
      );

      if (
        existingAfterRace &&
        (existingAfterRace.status === 'paid' ||
          existingAfterRace.status === 'completed')
      ) {
        enrollment = existingAfterRace;
      } else {
        const result = await enrollmentsCollection.findOneAndUpdate(
          enrollmentFilter,
          { $set: enrollmentUpdate.$set },
          { returnDocument: 'after' }
        );
        enrollment = result?.value ?? result;
      }
    }

    return res.status(200).json({
      success: true,
      message: 'Payment verified and enrollment confirmed',
      data: {
        enrollment,
        alreadyVerified: false
      }
    });
  } catch (error) {
    console.error('Failed to verify checkout session:', error);

    return res.status(500).json({
      success: false,
      message: 'Failed to verify payment'
    });
  }
});

// Get all users (admin only)
app.get('/users', verifyToken, verifyRole('admin'), async (req, res) => {
  try {
    const users = await usersCollection
      .find({})
      .sort({ createdAt: -1 })
      .toArray();

    return res.status(200).json({
      success: true,
      count: users.length,
      data: users
    });
  } catch (error) {
    console.error('Failed to fetch users:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch users'
    });
  }
});

const USER_ROLES = ['student', 'instructor', 'admin'];

// Change a user's role (admin only)
app.patch('/users/:id/role', verifyToken, verifyRole('admin'), async (req, res) => {
  try {
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    const role = String(req.body?.role || '').toLowerCase();

    if (!USER_ROLES.includes(role)) {
      return res.status(400).json({
        success: false,
        message: 'Role must be student, instructor, or admin'
      });
    }

    const result = await usersCollection.findOneAndUpdate(
      { _id: new ObjectId(id) },
      {
        $set: {
          role,
          updatedAt: new Date()
        }
      },
      { returnDocument: 'after' }
    );

    const user = result?.value ?? result;

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    return res.status(200).json({
      success: true,
      message: 'User role updated',
      data: user
    });
  } catch (error) {
    console.error('Failed to update user role:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to update user role'
    });
  }
});

// Block or unblock a user (admin only)
app.patch('/users/:id/status', verifyToken, verifyRole('admin'), async (req, res) => {
  try {
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    const isBlocked = req.body?.isBlocked;

    if (typeof isBlocked !== 'boolean') {
      return res.status(400).json({
        success: false,
        message: 'isBlocked must be true or false'
      });
    }

    if (isBlocked && id === req.user.id) {
      return res.status(400).json({
        success: false,
        message: 'You cannot block your own account'
      });
    }

    const result = await usersCollection.findOneAndUpdate(
      { _id: new ObjectId(id) },
      {
        $set: {
          isBlocked,
          banned: isBlocked,
          updatedAt: new Date()
        }
      },
      { returnDocument: 'after' }
    );

    const user = result?.value ?? result;

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    return res.status(200).json({
      success: true,
      message: isBlocked ? 'User blocked' : 'User unblocked',
      data: user
    });
  } catch (error) {
    console.error('Failed to update user status:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to update user status'
    });
  }
});

app.listen(port, () => {
  console.log(`Example app listening on port ${port}`);
});

export default app;