// The 50 demo orders the server inserts into an empty database (design §7.3; requirement 15.4).
// The rows are in creation order, oldest first, so the ids 1 to 50 follow createdAt as they do for
// orders created through the API. Dates are offsets, so the data moves with today:
// - dueInDays: days from today to the due date, negative when it has passed.
// - createdDaysAgo: whole days before now that the order was created, never after its due date.
// The mix: 20 PENDING, 15 IN_PROGRESS and 15 COMPLETED. Eight open orders are overdue (by 1, 2, 3,
// 5, 7, 9, 12 and 20 days), four are due today or tomorrow, and the other open orders are due in
// 2 to 90 days. Completed orders are mostly past their due dates, which shows that a completed
// order is never flagged as overdue. Quantities run from 1 to 50,000 units, 1 and 10,000 included,
// so the volume part of the priority gauge shows its whole range.
import type { OrderStatus } from '@sudu/shared';

/** One seed order. seed.ts turns the offsets into dates. */
export interface SeedOrder {
  productName: string;
  quantity: number;
  status: OrderStatus;
  /** Days from today to the due date; negative for a date that has passed. */
  dueInDays: number;
  /** Whole days before now that the order was created, from 0 to 60. */
  createdDaysAgo: number;
}

type Row = readonly [
  productName: string,
  quantity: number,
  status: OrderStatus,
  dueInDays: number,
  createdDaysAgo: number,
];

// [productName, quantity, status, dueInDays, createdDaysAgo]
const ROWS: readonly Row[] = [
  ['Conveyor drive drum 400 mm', 6, 'COMPLETED', -35, 60],
  ['Hydraulic cylinder rod 40 mm', 60, 'COMPLETED', -30, 58],
  ['Spring washer M10, hardened', 20_000, 'COMPLETED', -36, 57],
  ['Laser-cut base plate 3 mm', 900, 'COMPLETED', -27, 55],
  ['Bronze bushing 20 mm bore', 800, 'COMPLETED', -40, 54],
  ['Press brake back gauge assembly', 2, 'IN_PROGRESS', 12, 52],
  ['Machined valve body, 316L', 250, 'COMPLETED', -16, 51],
  ['Hydraulic manifold block', 30, 'IN_PROGRESS', -20, 50],
  ['Lathe chuck jaw set', 8, 'COMPLETED', -28, 49],
  ['Copper busbar 30 × 5 mm', 1_800, 'COMPLETED', -19, 48],
  ['Robot gripper finger set', 16, 'COMPLETED', -11, 46],
  ['Nylon spacer 10 mm', 12_000, 'COMPLETED', -24, 45],
  ['Gearbox housing, cast iron', 45, 'PENDING', -12, 44],
  ['Stainless mixing paddle', 10, 'IN_PROGRESS', 5, 43],
  ['Die-cast pump impeller', 500, 'COMPLETED', -6, 41],
  ['Hydraulic pump housing', 80, 'IN_PROGRESS', 3, 40],
  ['Stainless flange DN50', 300, 'IN_PROGRESS', -9, 39],
  ['Powder-coated cover panel', 700, 'COMPLETED', -10, 38],
  ['Linear guide rail 600 mm', 160, 'IN_PROGRESS', 8, 36],
  ['Gearbox output shaft', 120, 'IN_PROGRESS', -7, 35],
  ['Welding fixture, frame rail', 1, 'IN_PROGRESS', 2, 34],
  ['Weld nut M10', 6_000, 'COMPLETED', 4, 33],
  ['Spur gear, module 2, 40 teeth', 380, 'PENDING', 18, 32],
  ['Sheet-metal enclosure, IP65', 400, 'IN_PROGRESS', 14, 30],
  ['Brass hose fitting 1/2 in', 1_500, 'PENDING', 25, 29],
  ['Heat sink extrusion 120 mm', 1_000, 'COMPLETED', 9, 28],
  ['Conveyor roller 50 mm', 600, 'PENDING', -5, 26],
  ['Motor controller PCB assembly', 1_200, 'IN_PROGRESS', 10, 25],
  ['M8 hex bolt, zinc plated', 50_000, 'IN_PROGRESS', -3, 24],
  ['Silicone door gasket', 4_000, 'PENDING', 15, 23],
  ['Timing belt pulley, 30 teeth', 450, 'IN_PROGRESS', 0, 21],
  ['Steel shaft coupling 25 mm', 350, 'IN_PROGRESS', 6, 20],
  ['Wire harness, control cabinet', 220, 'IN_PROGRESS', 1, 19],
  ['Blind rivet 4.8 mm, aluminium', 30_000, 'PENDING', 21, 18],
  ['Aluminium mounting bracket 40×40', 2_500, 'PENDING', -2, 17],
  ['Chain sprocket, 18 teeth', 240, 'PENDING', 30, 16],
  ['Injection-moulded cable clip', 10_000, 'IN_PROGRESS', -1, 15],
  ['Pneumatic cylinder mount', 640, 'PENDING', 3, 14],
  ['CNC spindle cartridge', 4, 'PENDING', 45, 12],
  ['Threaded rod M12, 1 m', 2_000, 'PENDING', 0, 11],
  ['Pillow block bearing housing', 140, 'PENDING', 28, 10],
  ['Conveyor frame section 3 m', 18, 'PENDING', 60, 9],
  ['Coolant nozzle 1/4 in', 150, 'COMPLETED', 6, 8],
  ['Rubber grommet 12 mm', 15_000, 'PENDING', 35, 7],
  ['Inspection gauge, flange bore', 3, 'PENDING', 1, 6],
  ['Cable tie 300 mm, UV black', 40_000, 'PENDING', 90, 5],
  ['O-ring seal 20 × 2 mm, NBR', 5_000, 'PENDING', 20, 3],
  ['Air filter housing', 90, 'PENDING', 50, 2],
  ['Control panel faceplate', 1_100, 'PENDING', 75, 1],
  ['Brake disc, ventilated 280 mm', 200, 'PENDING', 14, 0],
];

/** The seed orders in insert order: the first gets id 1 in an empty table. */
export const SEED_ORDERS: readonly SeedOrder[] = ROWS.map(
  ([productName, quantity, status, dueInDays, createdDaysAgo]) => ({
    productName,
    quantity,
    status,
    dueInDays,
    createdDaysAgo,
  }),
);
