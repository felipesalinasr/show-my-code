import Stripe from 'stripe';
import { db } from './db';

const stripe = new Stripe('placeholder');
export async function charge(client: typeof db, cents: number) {
  return stripe.paymentIntents.create({ amount: cents, currency: 'usd' });
}
