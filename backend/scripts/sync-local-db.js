// copies everything from atlas into the local mongodb, so the offline backup has the same
// patients, visits, results and attachments. run it while online: npm run sync:local
// the local copy is replaced each time, so changes made only in the local copy are lost
const { MongoClient } = require('mongoose').mongo;
const config = require('../config');

const BATCH = 1000;

async function copyCollection(source, target, name) {
  // drop the old local copy first so it ends up exactly like atlas
  await target.collection(name).drop().catch((err) => {
    if (err.codeName !== 'NamespaceNotFound') throw err;
  });

  // copy the indexes too (like the unique patient_id), except the default _id one
  const indexes = (await source.collection(name).indexes()).filter((i) => i.name !== '_id_');
  await target.createCollection(name);
  if (indexes.length) {
    await target.collection(name).createIndexes(
      indexes.map(({ v, ns, ...index }) => index),
    );
  }

  // copy the documents in batches so big collections don't use too much memory
  let count = 0;
  let batch = [];
  for await (const doc of source.collection(name).find()) {
    batch.push(doc);
    if (batch.length === BATCH) {
      await target.collection(name).insertMany(batch, { ordered: false });
      count += batch.length;
      batch = [];
    }
  }
  if (batch.length) {
    await target.collection(name).insertMany(batch, { ordered: false });
    count += batch.length;
  }
  return count;
}

async function main() {
  if (config.useLocalDb) throw new Error('Run this without --local, it copies from Atlas');

  const atlas = new MongoClient(config.mongodbUri);
  const local = new MongoClient(config.localMongodbUri, { serverSelectionTimeoutMS: 5000 });
  try {
    await Promise.all([atlas.connect(), local.connect()]);
    const source = atlas.db();
    const target = local.db();

    const collections = await source.listCollections({ type: 'collection' }).toArray();
    for (const { name } of collections) {
      if (name.startsWith('system.')) continue;
      const count = await copyCollection(source, target, name);
      console.log(`${name}: ${count} documents`);
    }
    console.log(`Local backup is up to date (database "${target.databaseName}").`);
  } finally {
    await Promise.all([atlas.close(), local.close()]);
  }
}

main().catch((err) => {
  // only the error type and message, never the connection string
  const hint =
    err.name === 'MongoServerSelectionError'
      ? '. Check that the local MongoDB service is running and that you are online'
      : '';
  console.error(`Sync failed: ${err.name}${hint}`);
  process.exitCode = 1;
});
