import { ButtonBase, Popover, Stack, Typography } from '@mui/material';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { money } from './pharmacyApi';
import { Figure, NameCell, RowAction } from './PharmacyTable';

const whenOf = (iso: string): string => {
  const at = new Date(iso);
  const time = { hour: '2-digit', minute: '2-digit' } as const;
  const today = at.toDateString() === new Date().toDateString();
  return at.toLocaleString('en-GB', today ? time : { day: 'numeric', month: 'short', ...time });
};

export interface OnHold {
  id: string;
  at: string;
  name: string;
  items: number;
  total: number;
}

/** The bills on hold, of the counter or from suppliers. */
export function HeldBills({
  anchor, held, onOpen, onRemove, onClose,
}: {
  anchor: HTMLElement | null;
  held: OnHold[];
  onOpen: (id: string) => void;
  onRemove: (id: string) => void;
  onClose: () => void;
}): React.JSX.Element {
  return (
    <Popover
      open={Boolean(anchor) && held.length > 0} anchorEl={anchor} onClose={onClose}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      slotProps={{ paper: { sx: { mt: 1, p: 1, width: 380, maxWidth: '100%', maxHeight: 420, borderRadius: 2 } } }}
    >
      <Typography fontWeight={700} fontSize={14} sx={{ px: 1, py: 0.75 }}>Bills on hold</Typography>
      {held.map((h) => (
        <Stack key={h.id} direction="row" alignItems="center" spacing={1} sx={{ pr: 1 }}>
          <ButtonBase
            onClick={() => onOpen(h.id)}
            sx={{ flex: 1, minWidth: 0, p: 1, borderRadius: 1.5, justifyContent: 'space-between', textAlign: 'left', '&:hover, &:focus-visible': { bgcolor: 'action.hover' } }}
          >
            <NameCell wrap name={h.name} sub={`${h.items} ${h.items === 1 ? 'item' : 'items'} · ${whenOf(h.at)}`} />
            <Figure value={money(h.total)} />
          </ButtonBase>
          <RowAction label="Remove" danger icon={<DeleteOutlineIcon />} onClick={() => onRemove(h.id)} />
        </Stack>
      ))}
    </Popover>
  );
}
