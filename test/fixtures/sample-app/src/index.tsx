import { db } from './lib/db';
import { charge } from '@/lib/payments';
import Button from './components/Button';

export function App() {
  return <Button onClick={() => charge(db, 100)} />;
}
