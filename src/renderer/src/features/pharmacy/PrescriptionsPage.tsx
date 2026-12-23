import { useNavigate } from 'react-router-dom';
import { PrescriptionTable } from './PrescriptionTable';

export function PrescriptionsPage(): React.JSX.Element {
  const navigate = useNavigate();
  return (
    <PrescriptionTable
      onBill={(prescription) => navigate('/pharmacy/pos', { state: { prescription } })}
      onOpenBill={(id) => navigate(`/pharmacy/bills/${id}`)}
    />
  );
}
