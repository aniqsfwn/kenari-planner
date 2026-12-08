import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import type { Master } from '../src/server/factory/types.ts'

// Shared test setup: where the simulator lives and its master data (read once from the simulator's own code).

export const SIM_DIR = resolve(__dirname, process.env.SIM_DIR ?? '../../factory-sim')
export const HISTORY_DIR = resolve(SIM_DIR, 'history')
export const PROMPT_DIR = resolve(__dirname, '../prompts')
const PYTHON = process.env.PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3')

function readMaster(): Master {
  const script = `
import json, sys
sys.path.insert(0, r'${resolve(SIM_DIR, 'app')}')
import master as M
print(json.dumps(dict(
  stations={k: dict(name=v[0], capacity_min_per_day=v[1], setup_min=v[2]) for k, v in M.STATIONS.items()},
  overtime=dict(max_min_per_station_per_day=M.OT_MAX_MIN, cost_per_min=M.OT_COST_PER_MIN),
  products={k: dict(name=v[0], routing_min_per_unit=v[1], bom=[dict(material=m, qty=q, station=s) for m, q, s in v[2]]) for k, v in M.PRODUCTS.items()},
  materials={k: dict(name=v[0], unit_cost=v[1], supplier_options=[dict(supplier=o[0], lead_days=o[1], moq=o[2], order_multiple=o[3], price_factor=o[4]) for o in v[2]]) for k, v in M.MATERIALS.items()},
  suppliers=M.SUPPLIERS, expedite=dict(lead_days=M.EXPEDITE_LEAD, price_factor=M.EXPEDITE_PREMIUM), costs=dict(holding_rate_per_day=M.HOLD_RATE),
  calendar=json.load(open(r'${resolve(SIM_DIR, 'scenarios', 'practice1.json')}'))['calendar'])))
`
  return JSON.parse(execFileSync(PYTHON, ['-c', script], { encoding: 'utf8' })) as Master
}

export const MASTER = readMaster()
