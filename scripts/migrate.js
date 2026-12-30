import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import { fileURLToPath } from 'node:url';

const __dirname=path.dirname(fileURLToPath(import.meta.url));
const connectionString=process.env.DATABASE_ADMIN_URL;
if(!connectionString) throw new Error('DATABASE_ADMIN_URL is required to run migrations.');
const migrationsDir=path.join(__dirname,'../db/migrations');
const pool=new pg.Pool({connectionString,max:1});
try{
  const files=(await fs.readdir(migrationsDir)).filter(name=>name.endsWith('.sql')).sort();
  for(const file of files){
    const version=path.basename(file,'.sql');
    const exists=await pool.query(`SELECT to_regclass('public.schema_migrations') IS NOT NULL AS ready`);
    if(exists.rows[0].ready){
      const applied=await pool.query('SELECT 1 FROM schema_migrations WHERE version=$1',[version]);
      if(applied.rowCount){console.log(`Migration ${version} already applied.`);continue;}
    }
    const sql=await fs.readFile(path.join(migrationsDir,file),'utf8');
    await pool.query(sql);
    console.log(`Migration ${version} applied.`);
  }
}catch(error){console.error('Migration failed:',error.message);process.exitCode=1;}
finally{await pool.end();}
