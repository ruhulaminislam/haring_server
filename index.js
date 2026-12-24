import express from 'express';
import cors from 'cors';
import 'dotenv/config'
import { MongoClient, ObjectId } from 'mongodb';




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

app.get('/', (req, res) => {
  res.send('Hello World!');
});
// Create a new course instructor
app.post('/courses', async (req, res) => {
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
app.get('/courses/:id', async (req, res) => {
  const id = req.params.id;
  const course = await coursesCollection.findOne({ _id: new ObjectId(id) });
  res.send(course);
});
app.listen(port, () => {
  console.log(`Example app listening on port ${port}`);
});