// npm run setup:catalog -> fills the database in MONGODB_URI with a full starting set:
// medicines by category, specialties with doctors, pharmacies with stock, laboratories and lab tests.
// Safe to run again: it only adds what is missing. New passwords are written to accounts.local.txt.
//
// The people and businesses are invented, and licence numbers say TO-VERIFY. Replace them with real,
// checked details before patients use the site. Prices are starting figures, not market prices.
import { randomBytes } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { config, assertConfig } from './config.js';
import { User, Medicine, Inventory, LabTest } from './models.js';
import { getSettings, toDate, localDate, addDays } from './lib.js';

// category -> [name, needs prescription, price per unit in rupees]
const R = true; // prescription
const O = false; // over the counter
const MEDICINES = {
  'Pain relief and fever': [['Paracetamol 500mg', O, 1.5], ['Paracetamol 650mg', O, 2], ['Ibuprofen 400mg', O, 3], ['Aceclofenac 100mg', R, 5], ['Diclofenac 50mg', R, 3], ['Naproxen 500mg', R, 8], ['Tramadol 50mg', R, 9], ['Diclofenac gel 30g', O, 85]],
  Antibiotic: [['Amoxicillin 500mg', R, 12], ['Amoxicillin + Clavulanate 625mg', R, 22], ['Azithromycin 500mg', R, 24], ['Cefixime 200mg', R, 18], ['Ciprofloxacin 500mg', R, 7], ['Doxycycline 100mg', R, 8], ['Levofloxacin 500mg', R, 14], ['Metronidazole 400mg', R, 3]],
  Antiviral: [['Acyclovir 400mg', R, 11], ['Oseltamivir 75mg', R, 55], ['Valacyclovir 500mg', R, 30]],
  Antifungal: [['Fluconazole 150mg', R, 18], ['Terbinafine 250mg', R, 20], ['Itraconazole 100mg', R, 25], ['Clotrimazole cream 30g', O, 70]],
  'Allergy and cold': [['Cetirizine 10mg', O, 2.5], ['Levocetirizine 5mg', O, 3], ['Loratadine 10mg', O, 6], ['Fexofenadine 120mg', O, 12], ['Montelukast 10mg', R, 14], ['Cough syrup 100ml', O, 110], ['Saline nasal spray 20ml', O, 90]],
  'Respiratory and asthma': [['Salbutamol inhaler 100mcg', R, 160], ['Budesonide inhaler 200mcg', R, 320], ['Formoterol + Budesonide inhaler', R, 420], ['Theophylline 400mg', R, 6], ['Ambroxol syrup 100ml', O, 75]],
  'Stomach and digestion': [['Omeprazole 20mg', O, 4], ['Pantoprazole 40mg', R, 7], ['Ondansetron 4mg', R, 6], ['Domperidone 10mg', R, 3], ['Antacid gel 170ml', O, 120], ['ORS sachet', O, 22], ['Lactulose solution 100ml', O, 140], ['Loperamide 2mg', O, 3]],
  Diabetes: [['Metformin 500mg', R, 2], ['Metformin 1000mg', R, 4], ['Glimepiride 2mg', R, 6], ['Sitagliptin 100mg', R, 28], ['Dapagliflozin 10mg', R, 14], ['Insulin glargine pen', R, 650]],
  'Blood pressure': [['Amlodipine 5mg', R, 3], ['Lisinopril 10mg', R, 8], ['Losartan 50mg', R, 6], ['Telmisartan 40mg', R, 7], ['Atenolol 50mg', R, 3], ['Metoprolol 50mg', R, 6], ['Hydrochlorothiazide 12.5mg', R, 2]],
  'Heart and cholesterol': [['Atorvastatin 20mg', R, 10], ['Rosuvastatin 10mg', R, 12], ['Simvastatin 40mg', R, 14], ['Aspirin 75mg', R, 1], ['Clopidogrel 75mg', R, 8], ['Isosorbide mononitrate 20mg', R, 5]],
  Thyroid: [['Levothyroxine 50mcg', R, 2], ['Levothyroxine 100mcg', R, 2.5], ['Carbimazole 10mg', R, 5]],
  'Brain and nerves': [['Gabapentin 300mg', R, 12], ['Pregabalin 75mg', R, 14], ['Levetiracetam 500mg', R, 11], ['Sumatriptan 50mg', R, 45], ['Donepezil 5mg', R, 16]],
  'Mental health': [['Sertraline 50mg', R, 9], ['Escitalopram 10mg', R, 10], ['Fluoxetine 20mg', R, 6], ['Amitriptyline 25mg', R, 3], ['Clonazepam 0.5mg', R, 4]],
  'Skin care': [['Hydrocortisone cream 15g', O, 60], ['Mupirocin ointment 5g', R, 95], ['Adapalene gel 15g', R, 180], ['Benzoyl peroxide gel 20g', O, 130], ['Calamine lotion 100ml', O, 80], ['Permethrin cream 30g', R, 90]],
  'Eye and ear': [['Lubricant eye drops 10ml', O, 140], ['Moxifloxacin eye drops 5ml', R, 95], ['Olopatadine eye drops 5ml', R, 150], ['Ciprofloxacin ear drops 10ml', R, 45]],
  "Women's health": [['Folic acid 5mg', O, 1], ['Iron + Folic acid tablet', O, 3], ['Mefenamic acid 500mg', R, 4], ['Progesterone 200mg', R, 24], ['Clomiphene 50mg', R, 15]],
  'Bone and joint': [['Calcium + Vitamin D3 tablet', O, 6], ['Alendronate 70mg', R, 40], ['Glucosamine 500mg', O, 9], ['Etoricoxib 90mg', R, 11]],
  'Vitamins and supplements': [['Vitamin C 500mg', O, 2], ['Vitamin D3 60000 IU', O, 30], ['Vitamin B complex', O, 2], ['Zinc 50mg', O, 4], ['Multivitamin tablet', O, 7]],
};

// specialty -> [fee in rupees, doctor names]
const SPECIALTIES = {
  'General Medicine': [400, ['Priya Sharma', 'Harsh Desai', 'Meera Nair']],
  Cardiology: [800, ['Arjun Mehta', 'Sunita Rao']],
  Dermatology: [600, ['Kavya Iyer', 'Rohan Kapadia']],
  Pediatrics: [500, ['Ananya Joshi', 'Vikram Sethi']],
  Orthopedics: [700, ['Nikhil Bhatt', 'Farah Qureshi']],
  Neurology: [900, ['Sameer Kulkarni', 'Divya Menon']],
  Psychiatry: [800, ['Ritika Bose', 'Imran Shaikh']],
  Gynecology: [650, ['Sneha Pillai', 'Pooja Trivedi']],
  Ophthalmology: [500, ['Manav Chawla', 'Lakshmi Krishnan']],
  ENT: [500, ['Deepak Varma', 'Shreya Ghosh']],
  Dentistry: [400, ['Aditya Solanki', 'Nisha Fernandes']],
  Gastroenterology: [800, ['Karan Malhotra', 'Bhavna Reddy']],
  Pulmonology: [750, ['Yash Vora', 'Tanvi Agarwal']],
  Endocrinology: [750, ['Rahul Saxena', 'Ishita Dutta']],
  Nephrology: [850, ['Gaurav Pandey', 'Rekha Thomas']],
  Urology: [800, ['Siddharth Jain', 'Alka Mishra']],
  Oncology: [1000, ['Devendra Shah', 'Maria Dsouza']],
  Rheumatology: [800, ['Parth Dave', 'Neelam Kaur']],
};

// business name, manager, address
const PHARMACIES = [
  ['CityCare Pharmacy', 'Neha Kapoor', '4 Market Street'],
  ['GreenCross Medicals', 'Jignesh Patel', '18 Station Road'],
  ['HealthPlus Chemist', 'Aarti Verma', '7 Lake View Road'],
  ['Wellness Point Pharmacy', 'Mohit Arora', '52 Ring Road'],
  ['Sunrise Medical Store', 'Komal Shah', '3 College Road'],
  ['Apex Drug House', 'Faisal Ansari', '29 Civil Lines'],
  ['LifeLine Pharmacy', 'Swati Kulkarni', '11 Garden Avenue'],
  ['Care & Cure Medicals', 'Ramesh Nair', '64 Temple Road'],
];

const LABS = [
  ['HealthFirst Diagnostics', 'Kiran Rao', '21 Station Road'],
  ['Precision Path Laboratory', 'Vandana Shetty', '9 Hospital Lane'],
  ['Metro Scan and Lab Centre', 'Ajay Bansal', '40 Ring Road'],
];

const LAB_TESTS = {
  'Complete blood count': 350, 'Blood sugar (fasting)': 120, 'Blood sugar (after meals)': 120, HbA1c: 450, 'Lipid profile': 600,
  'Thyroid profile': 550, 'Liver function test': 700, 'Kidney function test': 650, 'Urine routine': 150, 'Urine culture': 500,
  'Vitamin D': 900, 'Vitamin B12': 800, 'Iron studies': 750, 'C-reactive protein': 400, ESR: 100, 'Serum electrolytes': 500,
  'Dengue NS1 antigen': 600, 'Malaria parasite': 200, 'Widal test': 200, 'Stool routine': 150, ECG: 300, 'Chest X-ray': 450,
  'Ultrasound abdomen': 1200, '2D Echo': 1800, 'CT scan (head)': 2500, 'MRI (spine)': 6000,
};

const SUPPLIERS = ['MediSupply Inc.', 'PharmaDirect', 'GlobalMeds', 'PharmaWholesale', 'MedExpress'];
const accountsFile = fileURLToPath(new URL('../../accounts.local.txt', import.meta.url));
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '');
const paise = (rupees) => Math.round(rupees * 100);

const created = [];
/** Creates the account if the address is free, with its own random password. */
async function account(data, password) {
  const found = await User.findOne({ email: data.email });
  if (found) return found;
  const secret = password || `Mc-${randomBytes(7).toString('base64url')}7a`;
  const user = await User.create({ ...data, status: 'active', passwordHash: await bcrypt.hash(secret, 11) });
  created.push(`${data.role.padEnd(9)} ${data.email.padEnd(48)} ${password ? '(ADMIN_PASSWORD from server/.env)' : secret}`);
  return user;
}

export async function setupCatalog({ adminEmail, adminPassword }) {
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
  await account({ name: 'Administrator', email: adminEmail, role: 'admin' }, adminPassword);

  const settings = await getSettings();
  settings.specialties = [...new Set([...settings.specialties, ...Object.keys(SPECIALTIES)])];
  settings.categories = [...new Set([...settings.categories, ...Object.keys(MEDICINES)])];
  await settings.save();

  for (const [category, list] of Object.entries(MEDICINES)) {
    for (const [name, requiresPrescription] of list) {
      await Medicine.updateOne({ name }, { $setOnInsert: { name, category, requiresPrescription } }, { upsert: true });
    }
  }
  for (const [name, price] of Object.entries(LAB_TESTS)) {
    await LabTest.updateOne({ name }, { $setOnInsert: { name, price: paise(price) } }, { upsert: true });
  }

  let n = 0;
  for (const [specialization, [fee, names]] of Object.entries(SPECIALTIES)) {
    for (const name of names) {
      n += 1;
      await account({
        name, email: `dr.${slug(name)}@medicare.example`, role: 'doctor', specialization, fee: paise(fee),
        licenseNumber: `TO-VERIFY-DOC-${String(n).padStart(3, '0')}`,
      });
    }
  }
  const business = (role, field, code) => async ([title, name, address], i) => account({
    name, email: `${slug(title)}@medicare.example`, role, [field]: title, address,
    licenseNumber: `TO-VERIFY-${code}-${String(i + 1).padStart(3, '0')}`,
  });
  for (const [i, row] of LABS.entries()) await business('lab', 'labName', 'LAB')(row, i);

  const medicines = await Medicine.find().sort({ name: 1 });
  const price = new Map(Object.values(MEDICINES).flat().map(([name, , rupees]) => [name, rupees]));
  for (const [p, row] of PHARMACIES.entries()) {
    const pharmacy = await business('pharmacy', 'pharmacyName', 'PH')(row, p);
    await Inventory.bulkWrite(medicines.filter((m) => price.has(m.name)).map((m, i) => {
      const mix = (i * 7 + p * 13) % 17;
      const unit = price.get(m.name);
      const bulk = unit < 40; // tablets are stocked by the hundred, bottles and devices by the dozen
      const quantity = bulk ? 200 + mix * 20 : 24 + mix * 2;
      return {
        updateOne: {
          filter: { pharmacy: pharmacy._id, medicine: m._id },
          update: {
            $setOnInsert: {
              price: Math.round(paise(unit * (0.95 + (mix % 6) / 50)) / 10) * 10,
              reorderLevel: bulk ? 60 : 8,
              supplier: SUPPLIERS[(i + p) % SUPPLIERS.length],
              lastRestocked: new Date(),
              batches: [{ qty: quantity, expiry: toDate(addDays(localDate(), 270 + mix * 30)) }],
              movements: [{ type: 'added', qty: quantity, by: pharmacy._id }],
            },
          },
          upsert: true,
        },
      };
    }));
  }

  if (created.length) appendFileSync(accountsFile, `${created.join('\n')}\n`);
  return created.length;
}

assertConfig();
const email = (process.env.ADMIN_EMAIL || '').toLowerCase();
if (!email) {
  console.error('Set ADMIN_EMAIL in server/.env');
  process.exit(1);
}
const own = process.env.ADMIN_PASSWORD?.length >= 8 ? process.env.ADMIN_PASSWORD : undefined;
await mongoose.connect(config.mongoUri);
const added = await setupCatalog({ adminEmail: email, adminPassword: own });
console.log(`Catalog ready. ${added} new accounts${added ? ', listed in accounts.local.txt' : ''}.`);
await mongoose.disconnect();
