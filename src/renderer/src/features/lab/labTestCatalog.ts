export type LabParamInput = 'number' | 'text';

export interface LabParamDef {
  id: string;
  name: string;
  unit: string;
  rangeLabel: string;
  rangeLow: number | null;
  rangeHigh: number | null;
  qualitativeNormal?: string;
  input: LabParamInput;
}

export interface LabTestDef {
  key: string;
  name: string;
  aliases: string[];
  specimen: string;
  method?: string;
  parameters: LabParamDef[];
}

function p(
  id: string,
  name: string,
  unit: string,
  rangeLabel: string,
  rangeLow: number | null,
  rangeHigh: number | null,
  extra?: Partial<Pick<LabParamDef, 'qualitativeNormal' | 'input'>>,
): LabParamDef {
  return {
    id,
    name,
    unit,
    rangeLabel,
    rangeLow,
    rangeHigh,
    input: extra?.input ?? (rangeLow != null || rangeHigh != null ? 'number' : 'text'),
    qualitativeNormal: extra?.qualitativeNormal,
  };
}

const CBC: LabTestDef = {
  key: 'cbc',
  name: 'CBC',
  aliases: ['complete blood count', 'blood cbc', 'haemogram'],
  specimen: 'EDTA whole blood',
  method: 'Automated hematology analyzer',
  parameters: [
    p('hb', 'Hemoglobin', 'g/dL', '12.0 – 16.0', 12, 16),
    p('hct', 'Hematocrit', '%', '36 – 50', 36, 50),
    p('rbc', 'RBC Count', '×10⁶/µL', '4.0 – 5.5', 4.0, 5.5),
    p('wbc', 'WBC Count', '×10³/µL', '4.0 – 11.0', 4.0, 11.0),
    p('plt', 'Platelets', '×10³/µL', '150 – 450', 150, 450),
    p('mcv', 'MCV', 'fL', '80 – 100', 80, 100),
    p('mch', 'MCH', 'pg', '27 – 33', 27, 33),
    p('mchc', 'MCHC', 'g/dL', '32 – 36', 32, 36),
    p('rdw', 'RDW', '%', '11.5 – 14.5', 11.5, 14.5),
    p('neut', 'Neutrophils', '%', '40 – 70', 40, 70),
    p('lymph', 'Lymphocytes', '%', '20 – 40', 20, 40),
    p('mono', 'Monocytes', '%', '2 – 8', 2, 8),
    p('eos', 'Eosinophils', '%', '1 – 6', 1, 6),
    p('baso', 'Basophils', '%', '0 – 1', 0, 1),
  ],
};

const LIPID: LabTestDef = {
  key: 'lipid',
  name: 'Lipid Profile',
  aliases: ['lipid', 'cholesterol', 'lipids'],
  specimen: 'Serum (fasting 9–12 hours preferred)',
  method: 'Enzymatic / calculated',
  parameters: [
    p('chol', 'Total Cholesterol', 'mg/dL', '< 200', 0, 199),
    p('trig', 'Triglycerides', 'mg/dL', '< 150', 0, 149),
    p('hdl', 'HDL Cholesterol', 'mg/dL', '≥ 40', 40, 100),
    p('ldl', 'LDL Cholesterol', 'mg/dL', '< 100', 0, 99),
    p('vldl', 'VLDL Cholesterol', 'mg/dL', '5 – 40', 5, 40),
    p('ratio', 'Chol / HDL Ratio', '', '< 5.0', 0, 4.9),
  ],
};

const LFT: LabTestDef = {
  key: 'lft',
  name: 'LFTs',
  aliases: ['liver function', 'lft', 'liver function test', 'hepatic'],
  specimen: 'Serum',
  method: 'Spectrophotometry',
  parameters: [
    p('bili-t', 'Bilirubin (Total)', 'mg/dL', '0.2 – 1.2', 0.2, 1.2),
    p('bili-d', 'Bilirubin (Direct)', 'mg/dL', '0.0 – 0.3', 0, 0.3),
    p('alt', 'SGPT (ALT)', 'U/L', '7 – 56', 7, 56),
    p('ast', 'SGOT (AST)', 'U/L', '10 – 40', 10, 40),
    p('alp', 'Alkaline Phosphatase', 'U/L', '44 – 147', 44, 147),
    p('ggt', 'GGT', 'U/L', '9 – 48', 9, 48),
    p('tp', 'Total Protein', 'g/dL', '6.0 – 8.3', 6.0, 8.3),
    p('alb', 'Albumin', 'g/dL', '3.5 – 5.5', 3.5, 5.5),
    p('glob', 'Globulin', 'g/dL', '2.0 – 3.5', 2.0, 3.5),
  ],
};

const KFT: LabTestDef = {
  key: 'kft',
  name: 'KFTs',
  aliases: ['kidney function', 'rft', 'renal function', 'kft'],
  specimen: 'Serum',
  method: 'Spectrophotometry / ISE',
  parameters: [
    p('urea', 'Urea', 'mg/dL', '15 – 40', 15, 40),
    p('crea', 'Creatinine', 'mg/dL', '0.6 – 1.3', 0.6, 1.3),
    p('uric', 'Uric Acid', 'mg/dL', '3.5 – 7.2', 3.5, 7.2),
    p('na', 'Sodium (Na⁺)', 'mmol/L', '135 – 145', 135, 145),
    p('k', 'Potassium (K⁺)', 'mmol/L', '3.5 – 5.1', 3.5, 5.1),
    p('cl', 'Chloride (Cl⁻)', 'mmol/L', '98 – 107', 98, 107),
    p('bun', 'BUN', 'mg/dL', '7 – 20', 7, 20),
  ],
};

const URINE_RE: LabTestDef = {
  key: 'urine-re',
  name: 'Urine R/E',
  aliases: ['urine routine', 'urine re', 'urine analysis'],
  specimen: 'Midstream urine',
  method: 'Dipstick + microscopy',
  parameters: [
    p('color', 'Color', '', 'Pale yellow', null, null, { qualitativeNormal: 'Pale yellow' }),
    p('app', 'Appearance', '', 'Clear', null, null, { qualitativeNormal: 'Clear' }),
    p('sg', 'Specific Gravity', '', '1.005 – 1.030', 1.005, 1.03),
    p('ph', 'pH', '', '5.0 – 7.5', 5, 7.5),
    p('prot', 'Protein', '', 'Negative / Trace', null, null, { qualitativeNormal: 'Negative' }),
    p('glu', 'Glucose', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
    p('ket', 'Ketones', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
    p('bili', 'Bilirubin', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
    p('blood', 'Blood', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
    p('leu', 'Leukocytes', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
    p('nit', 'Nitrite', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
    p('rbc-m', 'RBC (microscopy)', '/HPF', '0 – 2', 0, 2),
    p('wbc-m', 'WBC (microscopy)', '/HPF', '0 – 5', 0, 5),
    p('epi', 'Epithelial cells', '/HPF', '0 – 5', 0, 5),
  ],
};

/** Range with a lower limit only (e.g. "> 90"): evaluateFlag needs both ends. Never shown. */
const NO_UPPER_LIMIT = 999_999;

/**
 * Further tests. Where the range differs for male / female, the label lists
 * both and there is no low/high, so no automatic flag is given (the report
 * does not know the patient's gender). Other ranges are the adult ones.
 */
const MORE_TESTS: LabTestDef[] = [
  /* Haematology */
  {
    key: 'hb',
    name: 'Haemoglobin (Hb)',
    aliases: ['hb', 'haemoglobin', 'hemoglobin'],
    specimen: 'EDTA blood',
    parameters: [
      p('hb', 'Haemoglobin (Hb)', 'g/dL', 'Adult: 11.5 – 16.0; 6–12 months: 11.3 – 14.1', 11.5, 16),
    ],
  },
  {
    key: 'mp-ict',
    name: 'Malarial Parasite ICT (MP)',
    aliases: ['mp', 'malaria', 'ict malaria', 'malarial parasite', 'mp ict'],
    specimen: 'EDTA blood',
    method: 'Immunochromatography (ICT)',
    parameters: [
      p('pf', 'Plasmodium Falciparum', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
      p('pv', 'Plasmodium Vivax', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
    ],
  },
  {
    key: 'mp-slide',
    name: 'MP by Slide',
    aliases: ['mp slide', 'malaria slide'],
    specimen: 'EDTA blood',
    method: 'Slide staining',
    parameters: [
      p('pf', 'Plasmodium Falciparum', '', 'Not Seen', null, null, { qualitativeNormal: 'Not Seen' }),
      p('pv', 'Plasmodium Vivax', '', 'Not Seen', null, null, { qualitativeNormal: 'Not Seen' }),
    ],
  },
  {
    key: 'pt-aptt',
    name: 'Coagulation Profile PT/INR, APTT',
    aliases: ['coagulation profile', 'pt/inr, aptt', 'pt aptt'],
    specimen: 'Sodium citrate blood',
    parameters: [
      p('pt', 'PT', 'Sec', '11 – 15', 11, 15),
      p('pt-c', 'PT Control', 'Sec', '—', null, null, { input: 'number' }),
      p('inr', 'INR', '', '0.8 – 1.2', 0.8, 1.2),
      p('aptt', 'APTT', 'Sec', '25 – 35', 25, 35),
      p('aptt-c', 'APTT Control', 'Sec', '—', null, null, { input: 'number' }),
    ],
  },
  {
    key: 'pt-inr',
    name: 'PT / INR',
    aliases: ['pt', 'inr', 'pt/inr', 'pt inr', 'prothrombin time'],
    specimen: 'Sodium citrate blood',
    parameters: [
      p('pt', 'Prothrombin Time (PT)', 'Sec', '11 – 15', 11, 15),
      p('pt-c', 'Control', 'Sec', '—', null, null, { input: 'number' }),
      p('inr', 'INR', '', '0.8 – 1.2', 0.8, 1.2),
    ],
  },
  {
    key: 'aptt',
    name: 'APTT',
    aliases: ['ptt', 'activated partial thromboplastin time'],
    specimen: 'Sodium citrate blood',
    parameters: [
      p('aptt', 'APTT', 'Sec', '25 – 35', 25, 35),
      p('aptt-c', 'Control', 'Sec', '—', null, null, { input: 'number' }),
    ],
  },
  {
    key: 'bt-ct',
    name: 'BT / CT',
    aliases: ['bt/ct', 'bt ct', 'bleeding time', 'clotting time'],
    specimen: 'Fresh blood (bedside)',
    method: 'Coagulation study',
    parameters: [
      p('bt', 'Bleeding Time (BT)', 'min', '2 – 7', 2, 7),
      p('ct', 'Clotting Time (CT)', 'min', '5 – 11', 5, 11),
    ],
  },
  {
    key: 'p-film',
    name: 'Peripheral Smear (P Film)',
    aliases: ['peripheral smear', 'peripheral film', 'p film', 'blood film'],
    specimen: 'EDTA blood',
    parameters: [
      p('rbc', 'RBC Morphology', '', '—', null, null),
      p('wbc', 'WBC', '', '—', null, null),
      p('plt', 'Platelets', '', '—', null, null),
      p('imp', 'Impression', '', '—', null, null),
    ],
  },
  {
    key: 'hb-electro',
    name: 'Hb Electrophoresis',
    aliases: ['haemoglobin electrophoresis', 'hemoglobin electrophoresis'],
    specimen: 'EDTA blood',
    parameters: [
      p('hba', 'HbA', '%', '95 – 98', 95, 98),
      p('hba2', 'HbA2', '%', '1.5 – 3.5', 1.5, 3.5),
      p('hbf', 'HbF', '%', '< 2', 0, 2),
      p('imp', 'Impression', '', '—', null, null),
    ],
  },
  {
    key: 'cross-match',
    name: 'Cross Matching with Screening',
    aliases: ['cross match', 'cross matching', 'crossmatch'],
    specimen: 'Clotted + EDTA blood (patient and donor)',
    parameters: [
      p('p-group', 'Patient Blood Group', '', '—', null, null),
      p('p-rh', 'Patient Rh Factor', '', '—', null, null),
      p('d-name', 'Donor Name', '', '—', null, null),
      p('d-group', 'Donor Blood Group', '', '—', null, null),
      p('d-rh', 'Donor Rh Factor', '', '—', null, null),
      p('d-hb', 'Donor Hb', 'g/dL', '> 12.5', 12.5, NO_UPPER_LIMIT),
      p('d-bag', 'Blood Bag No', '', '—', null, null),
      p('xm', "Donor's cells with recipient's serum in saline, Coomb's and albumin phase are", '', 'Compatible', null, null),
      p('d-hcv', 'Donor Anti HCV', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
      p('d-hbsag', 'Donor HBsAg', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
      p('d-vdrl', 'Donor VDRL', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
      p('d-hiv', 'Donor HIV', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
      p('d-mp', 'Donor MP (Malarial Parasites)', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
    ],
  },
  /* Chemistry */
  {
    key: 'ogtt',
    name: 'OGTT (Glucose Tolerance Test)',
    aliases: ['gtt', 'glucose tolerance test'],
    specimen: 'Fluoride blood: fasting, then 1 h and 2 h after 75 g glucose',
    parameters: [
      p('fasting', 'Fasting', 'mg/dL', '80 – 110', 80, 110),
      p('h1', 'After 1 Hour (75 gm Glucose)', 'mg/dL', '< 180', 0, 180),
      p('h2', 'After 2 Hours', 'mg/dL', 'Normal: < 140; Impaired: 140 – 199; Diabetic: ≥ 200', 0, 140),
    ],
  },
  {
    key: 'urea',
    name: 'Urea',
    aliases: ['blood urea', 'serum urea'],
    specimen: 'Clotted blood',
    parameters: [
      p('urea', 'Urea', 'mg/dL', 'Male: 10 – 50; Female / Child: 12 – 50', null, null, { input: 'number' }),
    ],
  },
  {
    key: 'creatinine',
    name: 'Creatinine',
    aliases: ['serum creatinine'],
    specimen: 'Clotted blood',
    parameters: [
      p('crea', 'Creatinine', 'mg/dL', '0.5 – 1.2', 0.5, 1.2),
    ],
  },
  {
    key: 'uric-acid',
    name: 'Uric Acid',
    aliases: ['serum uric acid'],
    specimen: 'Clotted blood',
    parameters: [
      p('uric', 'Uric Acid', 'mg/dL', 'Male: 3.5 – 7.0; Female / Child: 2.6 – 6.0', null, null, { input: 'number' }),
    ],
  },
  {
    key: 'alt',
    name: 'SGPT (ALT)',
    aliases: ['sgpt', 'alt'],
    specimen: 'Clotted blood',
    parameters: [
      p('alt', 'SGPT (ALT)', 'U/L', 'Male: < 45; Female / Child: 5 – 42', null, null, { input: 'number' }),
    ],
  },
  {
    key: 'ast',
    name: 'SGOT (AST)',
    aliases: ['sgot', 'ast'],
    specimen: 'Clotted blood',
    parameters: [
      p('ast', 'SGOT (AST)', 'U/L', 'Male: < 35; Female / Child: 5 – 34', null, null, { input: 'number' }),
    ],
  },
  {
    key: 'alp',
    name: 'Alkaline Phosphatase (ALP)',
    aliases: ['alp', 'alkaline phosphatase'],
    specimen: 'Clotted blood',
    parameters: [
      p('alp', 'Alkaline Phosphatase', 'U/L', '45 – 258', 45, 258),
    ],
  },
  {
    key: 'bilirubin',
    name: 'Bilirubin Total',
    aliases: ['bilirubin', 'total bilirubin', 'serum bilirubin'],
    specimen: 'Clotted blood',
    parameters: [
      p('bili-t', 'Total Bilirubin', 'mg/dL', 'Male: 0.2 – 1.1; Female / Child: 0.2 – 1.0', null, null, { input: 'number' }),
    ],
  },
  {
    key: 'calcium',
    name: 'Serum Calcium',
    aliases: ['calcium', 'ca'],
    specimen: 'Clotted blood (no tourniquet)',
    method: 'Spectrophotometric',
    parameters: [
      p('ca', 'Serum Calcium', 'mg/dL', 'Newborn (0–3 days): 7.0 – 12.0; Infant (3–7 days): 8.0 – 11.0; 1 week – 1 year: 8.5 – 10.5; Children: 10.0 – 12.0; Adults: 8.5 – 10.5', 8.5, 10.5),
    ],
  },
  {
    key: 'cholesterol',
    name: 'Cholesterol',
    aliases: ['total cholesterol', 'serum cholesterol'],
    specimen: 'Clotted blood',
    parameters: [
      p('chol', 'Cholesterol', 'mg/dL', 'Desirable: < 200; Borderline high: 200 – 239; High: > 239', 0, 199),
    ],
  },
  {
    key: 'triglycerides',
    name: 'Triglycerides',
    aliases: ['tg', 'triglyceride'],
    specimen: 'Clotted blood (fasting)',
    parameters: [
      p('tg', 'Triglycerides', 'mg/dL', 'Normal: < 150; Borderline high: 150 – 200; High: > 200', 0, 149),
    ],
  },
  {
    key: 'ldl',
    name: 'LDL Cholesterol',
    aliases: ['ldl'],
    specimen: 'Clotted blood (fasting)',
    parameters: [
      p('ldl', 'LDL Cholesterol', 'mg/dL', 'Normal: < 130; Borderline high: 130 – 159; High: 160 – 190', 0, 129),
    ],
  },
  {
    key: 'amylase',
    name: 'Serum Amylase',
    aliases: ['amylase'],
    specimen: 'Clotted blood',
    method: 'Enzymatic',
    parameters: [
      p('amy', 'Serum Amylase', 'U/L', 'Adult: < 96; Child: < 140', 0, 96),
    ],
  },
  {
    key: 'albumin',
    name: 'Serum Albumin',
    aliases: ['albumin'],
    specimen: 'Clotted blood',
    parameters: [
      p('alb', 'Albumin', 'g/dL', '3.5 – 5.0', 3.5, 5),
    ],
  },
  {
    key: 'egfr',
    name: 'eGFR',
    aliases: ['estimated gfr', 'gfr'],
    specimen: 'Clotted blood',
    parameters: [
      p('egfr', 'eGFR', 'mL/min/1.73m²', '> 90', 90, NO_UPPER_LIMIT),
    ],
  },
  {
    key: 'electrolytes',
    name: 'Serum Electrolytes',
    aliases: ['electrolytes', 's/e'],
    specimen: 'Clotted blood',
    method: 'Ion selective electrodes (ISE)',
    parameters: [
      p('na', 'Sodium (Na⁺)', 'mmol/L', '135 – 150', 135, 150),
      p('k', 'Potassium (K⁺)', 'mmol/L', '3.5 – 5.5', 3.5, 5.5),
      p('cl', 'Chloride (Cl⁻)', 'mmol/L', '92 – 110', 92, 110),
      p('ica', 'Ionic Calcium (Ca⁺⁺)', 'mmol/L', '1.10 – 1.35', 1.1, 1.35),
    ],
  },
  {
    key: 'sodium',
    name: 'Sodium (Na)',
    aliases: ['sodium', 'na', 'serum sodium'],
    specimen: 'Clotted blood',
    parameters: [
      p('na', 'Sodium (Na⁺)', 'mmol/L', '135 – 150', 135, 150),
    ],
  },
  {
    key: 'potassium',
    name: 'Potassium (K)',
    aliases: ['potassium', 'serum potassium'],
    specimen: 'Clotted blood',
    parameters: [
      p('k', 'Potassium (K⁺)', 'mmol/L', '3.5 – 5.5', 3.5, 5.5),
    ],
  },
  {
    key: 'chloride',
    name: 'Chloride',
    aliases: ['serum chloride'],
    specimen: 'Clotted blood',
    parameters: [
      p('cl', 'Chloride (Cl⁻)', 'mmol/L', '92 – 110', 92, 110),
    ],
  },
  {
    key: 'phosphorus',
    name: 'Serum Phosphorus',
    aliases: ['phosphorus', 'phosphate'],
    specimen: 'Clotted blood',
    parameters: [
      p('po4', 'Phosphorus', 'mg/dL', '2.5 – 4.5', 2.5, 4.5),
    ],
  },
  {
    key: 'magnesium',
    name: 'Magnesium',
    aliases: ['serum magnesium', 'mg'],
    specimen: 'Clotted blood',
    parameters: [
      p('mg', 'Magnesium', 'mg/dL', '1.6 – 2.6', 1.6, 2.6),
    ],
  },
  {
    key: 'bicarbonate',
    name: 'Bicarbonate (HCO3)',
    aliases: ['bicarbonate', 'hco3'],
    specimen: 'Clotted blood',
    parameters: [
      p('hco3', 'Bicarbonate (HCO₃⁻)', 'mmol/L', '20 – 30', 20, 30),
    ],
  },
  {
    key: 'iron',
    name: 'Serum Iron',
    aliases: ['iron'],
    specimen: 'Clotted blood',
    parameters: [
      p('fe', 'Serum Iron', 'µg/dL', '60 – 170', 60, 170),
    ],
  },
  {
    key: 'lipase',
    name: 'Serum Lipase',
    aliases: ['lipase'],
    specimen: 'Clotted blood',
    method: 'Enzymatic colorimetric (Cobas c311)',
    parameters: [
      p('lipase', 'Lipase (Serum)', 'U/L', '13 – 60', 13, 60),
    ],
  },
  {
    key: 'ldh',
    name: 'LDH (Serum)',
    aliases: ['ldh', 'lactate dehydrogenase'],
    specimen: 'Clotted blood',
    parameters: [
      p('ldh', 'LDH', 'U/L', '135 – 225', 135, 225),
    ],
  },
  {
    key: 'ldh-fluid',
    name: 'LDH (Pleural Fluid)',
    aliases: ['ldh fluid', 'pleural fluid ldh'],
    specimen: 'Pleural fluid',
    method: 'Enzymatic',
    parameters: [
      p('ldh', 'LDH (Fluid)', 'U/L', '< 130', 0, 130),
    ],
  },
  {
    key: 'cpk',
    name: 'CPK',
    aliases: ['ck', 'creatine kinase'],
    specimen: 'Clotted blood',
    parameters: [
      p('cpk', 'CPK', 'U/L', 'Male: 39 – 308; Female: 26 – 192', null, null, { input: 'number' }),
    ],
  },
  {
    key: 'ck-mb',
    name: 'CK-MB',
    aliases: ['ckmb', 'ck mb'],
    specimen: 'Clotted blood',
    parameters: [
      p('ckmb', 'CK-MB', 'U/L', '< 25', 0, 25),
    ],
  },
  {
    key: 'urine-albumin',
    name: 'Albumin (Spot Urine)',
    aliases: ['urine albumin', 'spot urine albumin'],
    specimen: 'Random urine',
    method: 'Spectrophotometric',
    parameters: [
      p('ualb', 'Urine Albumin', 'mg/L', '< 30', 0, 30),
    ],
  },
  {
    key: 'lactate',
    name: 'Serum Lactate',
    aliases: ['lactate', 'lactic acid'],
    specimen: 'Fluoride blood (on ice)',
    parameters: [
      p('lac', 'Lactate', 'mmol/L', '0.5 – 2.2', 0.5, 2.2),
    ],
  },
  /* Serology */
  {
    key: 'donor-screening',
    name: 'Donor Screening Report',
    aliases: ['donor screening'],
    specimen: 'Clotted blood',
    method: 'Immunochromatography (ICT)',
    parameters: [
      p('hcv', 'Anti HCV', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
      p('hbsag', 'HBsAg', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
      p('hiv', 'HIV', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
      p('vdrl', 'VDRL', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
      p('mp', 'MP (Malarial Parasites)', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
    ],
  },
  {
    key: 'hiv',
    name: 'HIV (ICT)',
    aliases: ['hiv', 'anti hiv'],
    specimen: 'Clotted blood',
    method: 'Immunochromatography (ICT)',
    parameters: [
      p('hiv', 'HIV 1 & 2 Antibodies', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
    ],
  },
  {
    key: 'viral-profile',
    name: 'Viral Profile (HBsAg, HCV, HIV)',
    aliases: ['viral profile', 'viral markers'],
    specimen: 'Clotted / EDTA blood',
    method: 'Immunochromatography (ICT)',
    parameters: [
      p('hbsag', 'HBsAg (ICT)', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
      p('hcv', 'HCV Ab (ICT)', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
      p('hiv', 'HIV Ab (ICT)', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
    ],
  },
  {
    key: 'hbsag-elisa',
    name: 'HBsAg (ELISA)',
    aliases: ['hbsag elisa', 'hep b elisa'],
    specimen: 'Clotted blood',
    method: 'ELISA',
    parameters: [
      p('hbsag', 'HBsAg (ELISA)', 'Index', 'Non-reactive: < 0.80', 0, 0.8),
    ],
  },
  {
    key: 'hcv-elisa',
    name: 'Anti HCV (ELISA)',
    aliases: ['hcv elisa', 'anti hcv elisa', 'hep c elisa'],
    specimen: 'Clotted blood',
    method: 'ELISA',
    parameters: [
      p('hcv', 'Anti HCV (ELISA)', 'Index', 'Non-reactive: < 1.00', 0, 1),
    ],
  },
  {
    key: 'hiv-elisa',
    name: 'HIV (ELISA)',
    aliases: ['hiv elisa'],
    specimen: 'Clotted blood',
    method: 'ELISA',
    parameters: [
      p('hiv', 'HIV 1 & 2 (ELISA)', 'Index', 'Non-reactive: < 1.00', 0, 1),
    ],
  },
  {
    key: 'h-pylori',
    name: 'H. Pylori (Antibody)',
    aliases: ['h pylori', 'h. pylori', 'helicobacter pylori'],
    specimen: 'Clotted blood',
    method: 'Immunochromatography (ICT)',
    parameters: [
      p('hp', 'H. Pylori Antibodies', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
    ],
  },
  {
    key: 'h-pylori-stool',
    name: 'H. Pylori Stool Antigen',
    aliases: ['h pylori stool antigen'],
    specimen: 'Stool',
    method: 'Immunochromatography (ICT)',
    parameters: [
      p('hpsa', 'H. Pylori Stool Antigen', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
    ],
  },
  {
    key: 'typhidot',
    name: 'Typhidot (IgG & IgM)',
    aliases: ['typhidot', 'typhoid'],
    specimen: 'Clotted blood',
    method: 'Immunochromatography (ICT)',
    parameters: [
      p('igm', 'Typhidot IgM', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
      p('igg', 'Typhidot IgG', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
    ],
  },
  {
    key: 'dengue-ns1',
    name: 'Dengue NS1',
    aliases: ['ns1'],
    specimen: 'Clotted blood',
    method: 'Immunoassay',
    parameters: [
      p('ns1', 'Dengue NS1 Antigen', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
    ],
  },
  {
    key: 'dengue-ab',
    name: 'Dengue Serology (IgG / IgM)',
    aliases: ['dengue igg / igm', 'dengue igm/igg', 'dengue serology'],
    specimen: 'Clotted blood',
    method: 'Immunochromatography (ICT)',
    parameters: [
      p('igm', 'Dengue IgM', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
      p('igg', 'Dengue IgG', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
    ],
  },
  {
    key: 'dengue-profile',
    name: 'Dengue Profile (NS1, IgM, IgG)',
    aliases: ['dengue', 'dengue profile'],
    specimen: 'Clotted blood',
    method: 'Immunochromatography (ICT)',
    parameters: [
      p('ns1', 'Dengue NS1 Antigen', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
      p('igm', 'Dengue IgM', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
      p('igg', 'Dengue IgG', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
    ],
  },
  {
    key: 'vdrl',
    name: 'VDRL',
    aliases: ['syphilis'],
    specimen: 'Clotted blood',
    method: 'Immunochromatography (ICT)',
    parameters: [
      p('vdrl', 'VDRL', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
    ],
  },
  {
    key: 'ra',
    name: 'RA Factor',
    aliases: ['ra', 'rheumatoid factor', 'rf'],
    specimen: 'Clotted blood',
    method: 'Latex agglutination',
    parameters: [
      p('ra', 'Rheumatoid Factor', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
    ],
  },
  {
    key: 'ra-qn',
    name: 'RA Factor (Quantitative)',
    aliases: ['ra quantitative'],
    specimen: 'Clotted blood',
    method: 'Agglutination',
    parameters: [
      p('ra', 'RA Factor Titre', '', '1:20 – 1:40', null, null),
    ],
  },
  {
    key: 'aso',
    name: 'ASO Titre',
    aliases: ['aso'],
    specimen: 'Clotted blood',
    method: 'Agglutination',
    parameters: [
      p('aso', 'Anti-Streptolysin O', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
    ],
  },
  {
    key: 'asot',
    name: 'ASOT (Quantitative)',
    aliases: ['asot'],
    specimen: 'Clotted blood',
    parameters: [
      p('asot', 'ASO Titre', 'IU/mL', '< 200', 0, 200),
    ],
  },
  {
    key: 'mycodot',
    name: 'Mycodot (TB)',
    aliases: ['mycodot'],
    specimen: 'Clotted blood',
    method: 'Immunochromatography (ICT)',
    parameters: [
      p('igm', 'Mycodot IgM', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
      p('igg', 'Mycodot IgG', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
    ],
  },
  {
    key: 'trop-i',
    name: 'Troponin I (Qualitative)',
    aliases: ['troponin i', 'trop i'],
    specimen: 'Clotted blood',
    method: 'Immunochromatography (ICT)',
    parameters: [
      p('tni', 'Troponin I', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
    ],
  },
  {
    key: 'trop-i-qn',
    name: 'Troponin I (Quantitative)',
    aliases: ['troponin i quantitative'],
    specimen: 'Clotted blood',
    method: 'FIA',
    parameters: [
      p('tni', 'Troponin I', 'ng/mL', '< 0.04', 0, 0.04),
    ],
  },
  {
    key: 'trop-t',
    name: 'Troponin T',
    aliases: ['trop t'],
    specimen: 'EDTA blood',
    method: 'Immunochromatography (ICT)',
    parameters: [
      p('tnt', 'Troponin T', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
    ],
  },
  {
    key: 'upt',
    name: 'Urine Pregnancy Test (UPT)',
    aliases: ['upt', 'pregnancy test', 'urine pregnancy test'],
    specimen: 'Urine',
    method: 'Strip test',
    parameters: [
      p('upt', 'Pregnancy Test', '', '—', null, null),
    ],
  },
  {
    key: 'spt',
    name: 'Serum Pregnancy Test',
    aliases: ['spt'],
    specimen: 'Clotted blood',
    parameters: [
      p('spt', 'Pregnancy Test', '', '—', null, null),
    ],
  },
  {
    key: 'beta-hcg',
    name: 'Beta HCG',
    aliases: ['bhcg', 'b-hcg', 'beta hcg', 'hcg'],
    specimen: 'Clotted blood',
    method: 'FIA',
    parameters: [
      p('bhcg', 'Beta HCG', 'mIU/mL', 'Male: < 5; Non-pregnant: < 10; 1st week pregnancy: 25 – 50; 4th week pregnancy: 1,000 – 30,000; 12th week pregnancy: 15,000 – 2,20,000; Trophoblastic disease: > 1,00,000', null, null, { input: 'number' }),
    ],
  },
  {
    key: 'brucella',
    name: 'Brucella',
    aliases: ['brucella igm'],
    specimen: 'Clotted blood',
    parameters: [
      p('bru', 'Serum Brucella IgM', 'Index', 'Negative: < 0.8', 0, 0.8),
    ],
  },
  {
    key: 'anti-ccp',
    name: 'Anti CCP',
    aliases: ['anti-ccp', 'ccp'],
    specimen: 'Clotted blood',
    parameters: [
      p('ccp', 'Anti CCP', 'U/mL', 'Negative: < 5.0; Positive: ≥ 5.0', 0, 4.99),
    ],
  },
  {
    key: 'ana',
    name: 'ANA',
    aliases: ['antinuclear antibodies'],
    specimen: 'Clotted blood',
    parameters: [
      p('ana', 'Antinuclear Antibodies', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
    ],
  },
  {
    key: 'anti-cardiolipin',
    name: 'Anti Cardiolipin',
    aliases: ['anti-cardiolipin'],
    specimen: 'Clotted blood',
    parameters: [
      p('acl', 'Anti Cardiolipin Antibodies', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
    ],
  },
  {
    key: 'attg',
    name: 'Anti tTG (IgA)',
    aliases: ['anti ttg', 'anti-ttg', 'ttg'],
    specimen: 'Clotted blood',
    parameters: [
      p('attg', 'Anti tTG IgA', 'U/mL', '< 10', 0, 10),
    ],
  },
  /* Hormones & markers */
  {
    key: 't3',
    name: 'T3',
    aliases: ['total t3'],
    specimen: 'Clotted blood',
    parameters: [
      p('t3', 'T3', 'ng/mL', '0.8 – 1.6', 0.8, 1.6),
    ],
  },
  {
    key: 't4',
    name: 'T4',
    aliases: ['total t4'],
    specimen: 'Clotted blood',
    parameters: [
      p('t4', 'T4', 'µg/dL', '5.0 – 11.5', 5, 11.5),
    ],
  },
  {
    key: 'ft3',
    name: 'Free T3',
    aliases: ['ft3'],
    specimen: 'Clotted blood',
    parameters: [
      p('ft3', 'Free T3', 'pg/mL', '2.0 – 4.4', 2, 4.4),
    ],
  },
  {
    key: 'ft4',
    name: 'Free T4',
    aliases: ['ft4'],
    specimen: 'Clotted blood',
    parameters: [
      p('ft4', 'Free T4', 'pg/mL', '7.3 – 15.4', 7.3, 15.4),
    ],
  },
  {
    key: 'fsh',
    name: 'FSH',
    aliases: ['follicle stimulating hormone'],
    specimen: 'Clotted blood',
    parameters: [
      p('fsh', 'FSH', 'mIU/mL', 'Male: 0.70 – 11.1; Female follicular: 1.20 – 15.0; Female luteal: 1.30 – 11.0; Menopause: 36.0 – 138.0', null, null, { input: 'number' }),
    ],
  },
  {
    key: 'lh',
    name: 'LH',
    aliases: ['luteinizing hormone'],
    specimen: 'Clotted blood',
    method: 'CMIA (Abbott Architect)',
    parameters: [
      p('lh', 'LH', 'mIU/mL', 'Male: 0.8 – 7.6; Female follicular: 1.25 – 12.5; Female luteal: 0.40 – 19.0; Menopause: 14.0 – 48.0', null, null, { input: 'number' }),
    ],
  },
  {
    key: 'prolactin',
    name: 'Prolactin',
    aliases: ['serum prolactin'],
    specimen: 'Clotted blood',
    parameters: [
      p('prl', 'Prolactin', 'ng/mL', 'Male: 4.0 – 15.2; Female: 3 – 23', null, null, { input: 'number' }),
    ],
  },
  {
    key: 'vit-d',
    name: 'Vitamin D3',
    aliases: ['vitamin d', 'vit d', 'vit d3', '25-oh vitamin d'],
    specimen: 'Clotted blood',
    method: 'FIA',
    parameters: [
      p('vitd', '25-OH Vitamin D', 'ng/mL', 'Seriously deficient: < 10; Insufficient: 10 – 30; Normal: 30 – 100; Toxicity: > 100', 30, 100),
    ],
  },
  {
    key: 'vit-b12',
    name: 'Vitamin B12',
    aliases: ['vit b12', 'b12'],
    specimen: 'Clotted blood',
    parameters: [
      p('b12', 'Vitamin B12', 'pg/mL', 'Deficient: < 145; Indeterminate: 145 – 180; Normal: 180 – 900; High: > 900', 180, 900),
    ],
  },
  {
    key: 'ferritin',
    name: 'Serum Ferritin',
    aliases: ['ferritin'],
    specimen: 'Clotted blood',
    method: 'FIA',
    parameters: [
      p('ferr', 'Ferritin', 'ng/mL', 'Male: 30 – 400; Female: 14 – 150', null, null, { input: 'number' }),
    ],
  },
  {
    key: 'pth',
    name: 'PTH (Parathyroid Hormone)',
    aliases: ['pth', 'parathyroid hormone'],
    specimen: 'Clotted blood',
    method: 'CLIA',
    parameters: [
      p('pth', 'Intact PTH', 'pg/mL', '10 – 88', 10, 88),
    ],
  },
  {
    key: 'amh',
    name: 'AMH (Anti Mullerian Hormone)',
    aliases: ['amh', 'anti mullerian hormone'],
    specimen: 'Clotted blood',
    parameters: [
      p('amh', 'AMH', 'ng/mL', 'Female under 33 years: 2.00 – 6.00; Female 33 – 40 years: 1.70 – 5.00; Female over 40 years: 1.10 – 4.60', null, null, { input: 'number' }),
    ],
  },
  {
    key: 'testosterone',
    name: 'Testosterone',
    aliases: ['serum testosterone'],
    specimen: 'Clotted blood',
    parameters: [
      p('testo', 'Testosterone', 'ng/dL', 'Male: 280 – 1100; Female: 15 – 70', null, null, { input: 'number' }),
    ],
  },
  {
    key: 'progesterone',
    name: 'Progesterone',
    aliases: ['serum progesterone'],
    specimen: 'Clotted blood',
    parameters: [
      p('prog', 'Progesterone', 'ng/mL', 'Male: 0.2 – 1.4; Female follicular: 0.2 – 1.5; Female luteal: 1.7 – 27.0; Postmenopause: < 0.7', null, null, { input: 'number' }),
    ],
  },
  {
    key: 'insulin',
    name: 'Insulin (Fasting)',
    aliases: ['insulin', 'fasting insulin'],
    specimen: 'Clotted blood (fasting)',
    parameters: [
      p('ins', 'Insulin', 'µIU/mL', '2.6 – 24.9', 2.6, 24.9),
    ],
  },
  {
    key: 'psa',
    name: 'PSA',
    aliases: ['prostate specific antigen'],
    specimen: 'Clotted blood',
    parameters: [
      p('psa', 'Total PSA', 'ng/mL', '< 4', 0, 4),
    ],
  },
  {
    key: 'cea',
    name: 'CEA',
    aliases: ['carcinoembryonic antigen'],
    specimen: 'Clotted blood',
    parameters: [
      p('cea', 'CEA', 'ng/mL', '< 5', 0, 5),
    ],
  },
  {
    key: 'ca-125',
    name: 'CA-125',
    aliases: ['ca 125', 'ca125'],
    specimen: 'Clotted blood',
    parameters: [
      p('ca125', 'CA-125', 'U/mL', '< 35', 0, 35),
    ],
  },
  {
    key: 'ca-19-9',
    name: 'CA 19-9',
    aliases: ['ca-19-9', 'ca19-9'],
    specimen: 'Clotted blood',
    parameters: [
      p('ca199', 'CA 19-9', 'U/mL', '< 37', 0, 37),
    ],
  },
  {
    key: 'ige',
    name: 'IgE (Total)',
    aliases: ['ige', 'total ige'],
    specimen: 'Clotted blood',
    parameters: [
      p('ige', 'Total IgE', 'IU/mL', '< 100', 0, 100),
    ],
  },
  {
    key: 'iga',
    name: 'IgA',
    aliases: ['immunoglobulin a'],
    specimen: 'Clotted blood',
    parameters: [
      p('iga', 'IgA', 'mg/dL', '70 – 400', 70, 400),
    ],
  },
  {
    key: 'pro-bnp',
    name: 'NT Pro BNP',
    aliases: ['pro bnp', 'nt-probnp'],
    specimen: 'EDTA blood',
    parameters: [
      p('probnp', 'NT Pro BNP', 'pg/mL', '< 125', 0, 125),
    ],
  },
  {
    key: 'bnp',
    name: 'BNP',
    aliases: ['brain natriuretic peptide'],
    specimen: 'EDTA blood',
    parameters: [
      p('bnp', 'BNP', 'pg/mL', '< 100', 0, 100),
    ],
  },
  /* Urine & stool */
  {
    key: 'stool-re',
    name: 'Stool R/E',
    aliases: ['stool routine', 'stool re', 'stool analysis'],
    specimen: 'Stool',
    method: 'Microscopy',
    parameters: [
      p('colour', 'Colour', '', 'Brown', null, null, { qualitativeNormal: 'Brown' }),
      p('appear', 'Appearance', '', 'Formed', null, null),
      p('blood', 'Blood', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
      p('occult', 'Occult Blood', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
      p('cyst', 'Cyst', '', 'Nil', null, null, { qualitativeNormal: 'Nil' }),
      p('pus', 'Pus Cells', '', 'Nil', null, null, { qualitativeNormal: 'Nil' }),
      p('ova', 'Ova', '', 'Nil', null, null, { qualitativeNormal: 'Nil' }),
      p('troph', 'Trophozoites', '', 'Nil', null, null, { qualitativeNormal: 'Nil' }),
      p('yeast', 'Yeast Cells', '', 'Nil', null, null, { qualitativeNormal: 'Nil' }),
    ],
  },
  {
    key: 'stool-occult',
    name: 'Stool Occult Blood',
    aliases: ['occult blood', 'fobt'],
    specimen: 'Stool',
    parameters: [
      p('occult', 'Occult Blood', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
    ],
  },
  {
    key: 'semen',
    name: 'Semen Analysis',
    aliases: ['semen', 'semen analysis'],
    specimen: 'Fresh semen sample',
    method: 'Microscopy',
    parameters: [
      p('colour', 'Colour', '', 'Creamy White', null, null, { qualitativeNormal: 'Creamy White' }),
      p('consist', 'Consistency', '', 'Semi Gelatinous', null, null, { qualitativeNormal: 'Semi Gelatinous' }),
      p('vol', 'Volume', 'mL', '2 – 5', 2, 5),
      p('liq', 'Liquefaction', 'min', '20 min', null, null),
      p('abst', 'Abstinence', 'days', '3 – 5 days', null, null),
      p('count', 'Total Sperm Count', 'million/mL', '50 – 150', 50, 150),
      p('pus', 'Pus Cells', '/HPF', '0 – 2', null, null),
      p('rbc', 'RBCs', '/HPF', 'Nil', null, null, { qualitativeNormal: 'Nil' }),
      p('epi', 'Epithelial Cells', '/HPF', 'Nil', null, null, { qualitativeNormal: 'Nil' }),
      p('crys', 'Crystals', '/HPF', 'Nil', null, null, { qualitativeNormal: 'Nil' }),
      p('mot-a', 'Motility (a) Rapid progressive', '%', '—', null, null, { input: 'number' }),
      p('mot-b', 'Motility (b) Slow progressive', '%', 'a + b > 40', null, null, { input: 'number' }),
      p('mot-c', 'Motility (c) Non progressive', '%', '—', null, null, { input: 'number' }),
      p('mot-d', 'Motility (d) Non motile', '%', 'c + d < 30', null, null, { input: 'number' }),
      p('morph-n', 'Morphology: Normal', '%', '—', null, null, { input: 'number' }),
      p('morph-a', 'Morphology: Abnormal', '%', '—', null, null, { input: 'number' }),
      p('head-def', 'Head Defect', '%', '—', null, null, { input: 'number' }),
      p('tail-def', 'Tail Defect', '%', '—', null, null, { input: 'number' }),
    ],
  },
  {
    key: 'urine-drug',
    name: 'Urine for Drugs of Abuse',
    aliases: ['urine drug screen', 'drugs of abuse'],
    specimen: 'Urine',
    parameters: [
      p('d1', 'Morphine / Opiates', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
      p('d2', 'Cannabis (THC)', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
      p('d3', 'Amphetamine', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
      p('d4', 'Benzodiazepines', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
      p('d5', 'Cocaine', '', 'Negative', null, null, { qualitativeNormal: 'Negative' }),
    ],
  },
  /* Microbiology & PCR */
  {
    key: 'pus-cs',
    name: 'Pus Culture & Sensitivity',
    aliases: ['pus c/s', 'pus culture'],
    specimen: 'Pus swab',
    parameters: [
      p('growth', 'Culture Result', '', 'No Growth', null, null, { qualitativeNormal: 'No Growth' }),
      p('org', 'Organism Isolated', '', '—', null, null),
      p('count', 'Colony Count', '', '—', null, null),
      p('sens', 'Sensitive To', '', '—', null, null),
      p('res', 'Resistant To', '', '—', null, null),
    ],
  },
  {
    key: 'blood-cs',
    name: 'Blood Culture & Sensitivity',
    aliases: ['blood c/s', 'blood culture'],
    specimen: 'Blood culture vial',
    parameters: [
      p('growth', 'Culture Result', '', 'No Growth', null, null, { qualitativeNormal: 'No Growth' }),
      p('org', 'Organism Isolated', '', '—', null, null),
      p('count', 'Colony Count', '', '—', null, null),
      p('sens', 'Sensitive To', '', '—', null, null),
      p('res', 'Resistant To', '', '—', null, null),
    ],
  },
  {
    key: 'stool-cs',
    name: 'Stool Culture & Sensitivity',
    aliases: ['stool c/s', 'stool culture'],
    specimen: 'Stool',
    parameters: [
      p('growth', 'Culture Result', '', 'No Growth', null, null, { qualitativeNormal: 'No Growth' }),
      p('org', 'Organism Isolated', '', '—', null, null),
      p('count', 'Colony Count', '', '—', null, null),
      p('sens', 'Sensitive To', '', '—', null, null),
      p('res', 'Resistant To', '', '—', null, null),
    ],
  },
  {
    key: 'pcr-hcv',
    name: 'HCV RNA by PCR (Quantitative)',
    aliases: ['hcv pcr', 'hcv rna'],
    specimen: 'EDTA blood',
    method: 'Real-time PCR',
    parameters: [
      p('pcr', 'Result', '', 'Not Detected', null, null, { qualitativeNormal: 'Not Detected' }),
      p('load', 'Viral Load', 'IU/mL', '—', null, null),
    ],
  },
  {
    key: 'pcr-hbv',
    name: 'HBV DNA by PCR (Quantitative)',
    aliases: ['hbv pcr', 'hbv dna'],
    specimen: 'EDTA blood',
    method: 'Real-time PCR',
    parameters: [
      p('pcr', 'Result', '', 'Not Detected', null, null, { qualitativeNormal: 'Not Detected' }),
      p('load', 'Viral Load', 'IU/mL', '—', null, null),
    ],
  },
  {
    key: 'pcr-hiv',
    name: 'HIV RNA by PCR (Quantitative)',
    aliases: ['hiv pcr', 'hiv rna'],
    specimen: 'EDTA blood',
    method: 'Real-time PCR',
    parameters: [
      p('pcr', 'Result', '', 'Not Detected', null, null, { qualitativeNormal: 'Not Detected' }),
      p('load', 'Viral Load', 'IU/mL', '—', null, null),
    ],
  },
  {
    key: 'pap-smear',
    name: 'Pap Smear',
    aliases: ['pap'],
    specimen: 'Cervical smear',
    parameters: [
      p('adequacy', 'Specimen Adequacy', '', '—', null, null),
      p('finding', 'Findings', '', '—', null, null),
      p('imp', 'Impression', '', '—', null, null),
    ],
  },
];

export const LAB_TEST_CATALOG: LabTestDef[] = [
  CBC,
  {
    key: 'fbs',
    name: 'Blood Sugar (FBS)',
    aliases: ['fbs', 'fasting blood sugar', 'fasting glucose', 'blood sugar'],
    specimen: 'Plasma / serum (fasting 8–10 hours)',
    method: 'Hexokinase / GOD-POD',
    parameters: [
      p('fbs', 'Fasting Blood Glucose', 'mg/dL', '70 – 100', 70, 100),
    ],
  },
  {
    key: 'rbs',
    name: 'Blood Sugar (RBS)',
    aliases: ['rbs', 'random blood sugar', 'random glucose'],
    specimen: 'Plasma / serum',
    method: 'Hexokinase / GOD-POD',
    parameters: [
      p('rbs', 'Random Blood Glucose', 'mg/dL', '70 – 140', 70, 140),
    ],
  },
  {
    key: 'hba1c',
    name: 'HbA1c',
    aliases: ['hba1c', 'glycated hemoglobin', 'a1c'],
    specimen: 'EDTA whole blood',
    method: 'HPLC / immunoassay',
    parameters: [
      p('hba1c', 'HbA1c', '%', '4.0 – 5.6', 4.0, 5.6),
      p('eag', 'Estimated Avg Glucose', 'mg/dL', '70 – 114', 70, 114),
    ],
  },
  LIPID,
  LFT,
  KFT,
  URINE_RE,
  {
    key: 'urine-cs',
    name: 'Urine C/S',
    aliases: ['urine culture', 'urine cs'],
    specimen: 'Midstream urine (sterile)',
    method: 'Culture & sensitivity',
    parameters: [
      p('growth', 'Culture growth', '', 'No growth', null, null, { qualitativeNormal: 'No growth' }),
      p('org', 'Organism', '', '—', null, null),
      p('count', 'Colony count', 'CFU/mL', '< 10⁵', null, null),
      p('sens', 'Sensitivity', '', '—', null, null),
    ],
  },
  {
    key: 'tsh',
    name: 'Thyroid Profile (TSH)',
    aliases: ['tsh', 'thyroid stimulating hormone'],
    specimen: 'Serum',
    method: 'CLIA / ELISA',
    parameters: [
      p('tsh', 'TSH', 'µIU/mL', '0.4 – 4.0', 0.4, 4.0),
    ],
  },
  {
    key: 't3t4',
    name: 'Thyroid Profile (T3/T4)',
    aliases: ['t3', 't4', 'thyroid profile', 'tft'],
    specimen: 'Serum',
    method: 'CLIA / ELISA',
    parameters: [
      p('t3', 'Total T3', 'ng/dL', '80 – 200', 80, 200),
      p('t4', 'Total T4', 'µg/dL', '4.5 – 12.0', 4.5, 12.0),
      p('ft3', 'Free T3', 'pg/mL', '2.3 – 4.2', 2.3, 4.2),
      p('ft4', 'Free T4', 'ng/dL', '0.8 – 1.8', 0.8, 1.8),
      p('tsh2', 'TSH', 'µIU/mL', '0.4 – 4.0', 0.4, 4.0),
    ],
  },
  {
    key: 'ecg',
    name: 'ECG',
    aliases: ['ekg', 'electrocardiogram'],
    specimen: '—',
    method: '12-lead ECG',
    parameters: [
      p('rate', 'Heart rate', 'bpm', '60 – 100', 60, 100),
      p('rhythm', 'Rhythm', '', 'Sinus', null, null, { qualitativeNormal: 'Sinus' }),
      p('pr', 'PR interval', 'ms', '120 – 200', 120, 200),
      p('qrs', 'QRS duration', 'ms', '80 – 120', 80, 120),
      p('qtc', 'QTc', 'ms', '350 – 450', 350, 450),
      p('findings', 'Findings', '', 'Normal ECG', null, null, { qualitativeNormal: 'Normal ECG' }),
    ],
  },
  {
    key: 'xray',
    name: 'X-Ray',
    aliases: ['radiograph', 'x ray'],
    specimen: '—',
    method: 'Radiography',
    parameters: [
      p('region', 'Region / view', '', '—', null, null),
      p('findings', 'Findings', '', 'No acute abnormality', null, null, {
        qualitativeNormal: 'No acute abnormality',
      }),
      p('imp', 'Impression', '', '—', null, null),
    ],
  },
  {
    key: 'usg',
    name: 'Ultrasound',
    aliases: ['usg', 'sonography', 'ultrasound scan'],
    specimen: '—',
    method: 'Ultrasonography',
    parameters: [
      p('study', 'Study', '', '—', null, null),
      p('findings', 'Findings', '', 'Normal study', null, null, { qualitativeNormal: 'Normal study' }),
      p('imp', 'Impression', '', '—', null, null),
    ],
  },
  {
    key: 'covid',
    name: 'COVID-19 PCR',
    aliases: ['covid', 'sars-cov-2', 'covid pcr'],
    specimen: 'Nasopharyngeal swab',
    method: 'RT-PCR',
    parameters: [
      p('result', 'SARS-CoV-2 RNA', '', 'Not detected', null, null, { qualitativeNormal: 'Not detected' }),
      p('ct', 'Ct value', '', '—', null, null),
    ],
  },
  {
    key: 'hbsag',
    name: 'Hepatitis B',
    aliases: ['hbsag', 'hbv', 'hep b'],
    specimen: 'Serum',
    method: 'CLIA / rapid immunoassay',
    parameters: [
      p('hbsag', 'HBsAg', '', 'Non-reactive', null, null, { qualitativeNormal: 'Non-reactive' }),
    ],
  },
  {
    key: 'hcv',
    name: 'Hepatitis C',
    aliases: ['anti-hcv', 'hcv', 'hep c'],
    specimen: 'Serum',
    method: 'CLIA / rapid immunoassay',
    parameters: [
      p('hcv', 'Anti-HCV', '', 'Non-reactive', null, null, { qualitativeNormal: 'Non-reactive' }),
    ],
  },
  {
    key: 'blood-group',
    name: 'Blood Group',
    aliases: ['abo', 'rh', 'blood grouping'],
    specimen: 'EDTA whole blood',
    method: 'Tube / gel card',
    parameters: [
      p('abo', 'ABO group', '', '—', null, null),
      p('rh', 'Rh (D)', '', '—', null, null),
    ],
  },
  {
    key: 'esr',
    name: 'ESR',
    aliases: ['sed rate', 'erythrocyte sedimentation'],
    specimen: 'Citrated / EDTA blood',
    method: 'Westergren',
    parameters: [
      p('esr', 'ESR (1 hour)', 'mm/hr', '0 – 20', 0, 20),
    ],
  },
  {
    key: 'crp',
    name: 'CRP',
    aliases: ['c-reactive protein', 'crp quantitative'],
    specimen: 'Serum',
    method: 'Immunoturbidimetry',
    parameters: [
      p('crp', 'C-Reactive Protein', 'mg/L', '< 5.0', 0, 4.9),
    ],
  },
  ...MORE_TESTS,
];

export const LAB_TEST_OPTIONS = LAB_TEST_CATALOG.map((t) => t.name);

function genericTest(name: string): LabTestDef {
  return {
    key: 'custom',
    name,
    aliases: [],
    specimen: 'As per request',
    parameters: [p('result', name, '', '—', null, null)],
  };
}

export function resolveLabTest(testName: string): LabTestDef {
  const raw = testName.trim();
  if (!raw) return genericTest('Laboratory Test');
  const lower = raw.toLowerCase();
  const exact = LAB_TEST_CATALOG.find((t) => t.name.toLowerCase() === lower);
  if (exact) return exact;
  // MORE_TESTS match only on a whole name or alias: short names such as "ANA"
  // or "IgA" would otherwise be found inside unrelated words ("analysis").
  const more = MORE_TESTS.find((t) => t.aliases.includes(lower));
  if (more) return more;
  const alias = LAB_TEST_CATALOG.find(
    (t) =>
      !MORE_TESTS.includes(t) &&
      (t.aliases.some((a) => a === lower || lower.includes(a) || a.includes(lower)) ||
        lower.includes(t.name.toLowerCase())),
  );
  return alias ?? genericTest(raw);
}
