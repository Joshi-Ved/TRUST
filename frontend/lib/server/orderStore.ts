import type { Order } from "@/lib/icp-agent";
import { roleOf, type OrderRole } from "@/lib/orderActions";
import { HttpError } from "./http";
import { readJson, updateJson } from "./jsonStore";

const FILE = "orders.json";

/** Every order of every wallet. Filter with `roleOf` or use `orderFor` before showing any. */
export const readOrders = () => readJson<Order[]>(FILE, []);

/** Changes the list of orders under the store's write lock. */
export const updateOrders = (update: (all: Order[]) => Order[]) => updateJson<Order[]>(FILE, [], update);

/** Changes one order under the store's write lock and returns the result. `patch` may throw to cancel. */
export async function patchOrder(orderId: string, patch: (o: Order, all: Order[]) => Order): Promise<Order> {
  let result: Order | undefined;
  await updateOrders((all) => all.map((o) => (o.orderId === orderId ? (result = patch(o, all)) : o)));
  if (!result) throw new HttpError(404, "Order not found.");
  return result;
}

/** The order, if `address` is a party to it. Others get the same answer as for an order that does not exist. */
export async function orderFor(orderId: unknown, address: string): Promise<{ order: Order; role: OrderRole }> {
  const order = typeof orderId === "string" ? (await readOrders()).find((o) => o.orderId === orderId) : undefined;
  const role = order ? roleOf(order, address) : null;
  if (!order || !role) throw new HttpError(404, "Order not found.");
  return { order, role };
}
