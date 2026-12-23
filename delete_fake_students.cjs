const admin = require('firebase-admin');
admin.initializeApp({
  projectId: process.env.FIREBASE_PROJECT_ID || 'nexora-2023'
});
const db = admin.firestore();

async function deleteFake() {
  const snapshot = await db.collection('users').get();
  let count = 0;
  for (const doc of snapshot.docs) {
    const data = doc.data();
    if (data.email && data.email.includes('@nexora.edu')) {
      console.log('Deleting:', doc.id, data.email);
      await doc.ref.delete();
      count++;
    }
  }
  console.log('Deleted', count, 'fake users');
}
deleteFake().catch(console.error);
