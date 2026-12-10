CREATE TABLE IF NOT EXISTS hero_content (
  id SERIAL PRIMARY KEY,
  badge_text VARCHAR(255),
  headline TEXT,
  subheadline TEXT,
  primary_cta_text VARCHAR(100),
  primary_cta_link VARCHAR(255),
  secondary_cta_text VARCHAR(100),
  secondary_cta_link VARCHAR(255),
  bg_image_url TEXT,
  stat1_value VARCHAR(50),
  stat1_label VARCHAR(100),
  stat2_value VARCHAR(50),
  stat2_label VARCHAR(100),
  stat3_value VARCHAR(50),
  stat3_label VARCHAR(100),
  stat4_value VARCHAR(50),
  stat4_label VARCHAR(100),
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS about_content (
  id SERIAL PRIMARY KEY,
  section_title VARCHAR(150),
  headline TEXT,
  description_para1 TEXT,
  description_para2 TEXT,
  mission TEXT,
  vision TEXT,
  facility_area VARCHAR(100),
  machinist_strength VARCHAR(100),
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS services_products (
  id SERIAL PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  category VARCHAR(100) NOT NULL,
  summary TEXT,
  description TEXT,
  specifications JSONB DEFAULT '[]'::jsonb,
  image_url TEXT,
  is_featured BOOLEAN DEFAULT true,
  sort_order INTEGER DEFAULT 1,
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS machinery_equipment (
  id SERIAL PRIMARY KEY,
  machine_name VARCHAR(255) NOT NULL,
  category VARCHAR(100) NOT NULL,
  make_model VARCHAR(150),
  capacity VARCHAR(255),
  accuracy VARCHAR(150),
  quantity INTEGER DEFAULT 1,
  image_url TEXT,
  sort_order INTEGER DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS erp_machine_settings (
  machine_id INTEGER PRIMARY KEY REFERENCES machinery_equipment(id) ON DELETE CASCADE,
  machine_code TEXT,
  working_hours NUMERIC(5,2) CHECK (working_hours BETWEEN 0 AND 24),
  shift_configuration TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Available' CHECK (status IN ('Available','Maintenance','Out of service')),
  hourly_cost NUMERIC(14,2) CHECK (hourly_cost >= 0),
  maintenance_status TEXT NOT NULL DEFAULT '',
  production_available BOOLEAN NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX IF NOT EXISTS erp_machine_code_idx ON erp_machine_settings(upper(machine_code)) WHERE machine_code IS NOT NULL;

CREATE TABLE IF NOT EXISTS form_submissions (
  id SERIAL PRIMARY KEY,
  slug TEXT NOT NULL,
  form_name TEXT NOT NULL,
  answers JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
