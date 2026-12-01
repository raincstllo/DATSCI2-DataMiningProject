// Adds a few sample patients with visits more than 10 years old, so the "Records due for
// deletion" list on the Patients page can be shown: three whose whole record is that old,
// and one who still has a recent visit (only the old visit would be deleted).
// Usage: npm run seed:old-records (add -- --local to use the local backup database)
// Running it again skips patients that are already there.
const mongoose = require('mongoose');
const config = require('../config');
const Patient = require('../models/patient');
const Visit = require('../models/visit');
const { nextId } = require('../models/counter');

const SAMPLES = [
  {
    name: 'Rosalinda Mercado',
    contact_number: '09171234501',
    visits: [
      {
        date: '2013-03-14',
        services: [{ nature_of_visit: 'Extraction', teeth_operated: ['36'], fee: 500 }],
      },
      {
        date: '2014-08-02',
        services: [{ nature_of_visit: 'Cleaning', teeth_operated: [], fee: 600 }],
      },
    ],
  },
  {
    name: 'Ernesto Villanueva',
    contact_number: '09181234502',
    visits: [
      {
        date: '2012-11-20',
        services: [
          { nature_of_visit: 'Denture', teeth_operated: [], fee: 9000 },
          { nature_of_visit: 'X-ray', teeth_operated: [], fee: 300 },
        ],
      },
    ],
  },
  {
    name: 'Corazon Dizon',
    contact_number: null,
    visits: [
      {
        date: '2015-06-09',
        services: [{ nature_of_visit: 'Restoration', teeth_operated: ['14', '15'], fee: 500 }],
      },
    ],
  },
  {
    name: 'Teresita Ramos',
    contact_number: '09191234503',
    visits: [
      {
        date: '2014-05-10',
        services: [{ nature_of_visit: 'Crown', teeth_operated: ['21'], fee: 5500 }],
      },
      {
        date: '2025-09-15',
        services: [{ nature_of_visit: 'Consultation', teeth_operated: [], fee: 300 }],
      },
    ],
  },
];

async function main() {
  await mongoose.connect(config.mongodbUri);
  let added = 0;
  try {
    for (const sample of SAMPLES) {
      const exists = await Patient.exists({
        name: sample.name,
        contact_number: sample.contact_number,
      });
      if (exists) continue;
      const patientId = await nextId('patient', 'P');
      await Patient.create({
        patient_id: patientId,
        name: sample.name,
        contact_number: sample.contact_number,
      });
      for (const v of sample.visits) {
        await Visit.create({
          visit_id: await nextId('visit', 'V'),
          patient_id: patientId,
          date_visited: new Date(`${v.date}T00:00:00Z`),
          services: v.services,
        });
      }
      added += 1;
    }
    console.log(`Added ${added} sample patients with visits older than 10 years.`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error(`Could not add the sample records: ${err.name}`);
  process.exitCode = 1;
});
