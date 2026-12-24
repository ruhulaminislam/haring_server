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
  const course = req.body;
  const result = await coursesCollection.insertOne(course);
  res.send(result);
});
// Get all courses public
app.get('/courses', async (req, res) => {
  const courses = await coursesCollection.find().toArray();
  res.send(courses);
});
app.listen(port, () => {
  console.log(`Example app listening on port ${port}`);
});