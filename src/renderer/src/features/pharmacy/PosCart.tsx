import {
  Autocomplete, Box, IconButton, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
  TextField, Typography,
} from '@mui/material';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { baseUnitOf, formatStock, roundMoney, type PosProduct } from '@shared/pharmacy';
import { formatExpiry, money, num, unitOptions } from './pharmacyApi';
import { NumberField } from './PharmacyFields';
import { linePrice, type CartLine } from './posDraft';

const stockText = (p: PosProduct): string =>
  p.stock > 0 ? `${formatStock(p.stock, p.packs, baseUnitOf(p.type))} in stock` : 'Out of stock';

/** Search by name, generic name or company. With `onPick` it empties itself after each pick. */
export function ProductSearch({
  products, onPick, label, error, autoFocus,
}: {
  products: PosProduct[]; onPick: (p: PosProduct) => void; label: string; error?: boolean; autoFocus?: boolean;
}): React.JSX.Element {
  return (
    <Autocomplete
      size="small"
      options={products}
      value={null}
      blurOnSelect={false}
      clearOnBlur
      autoHighlight
      getOptionLabel={(p) => p.name}
      getOptionKey={(p) => p.id}
      filterOptions={(options, { inputValue }) => {
        const words = inputValue.trim().toLowerCase().split(/\s+/);
        return options
          .filter((p) => {
            const text = `${p.name} ${p.genericName ?? ''} ${p.company ?? ''}`.toLowerCase();
            return words.every((w) => text.includes(w));
          })
          .slice(0, 50);
      }}
      onChange={(_, p) => p && onPick(p)}
      noOptionsText="No medicine found"
      renderOption={({ key, ...props }, p) => (
        <Box component="li" key={key} {...props} sx={{ display: 'flex', gap: 2 }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography fontSize={14} fontWeight={600}>{p.name}</Typography>
            <Typography fontSize={12} color="text.secondary">
              {[p.type, p.genericName, p.company, p.rack && `Rack ${p.rack}`].filter(Boolean).join(' · ')}
            </Typography>
          </Box>
          <Box sx={{ textAlign: 'right' }}>
            <Typography fontSize={13.5} fontWeight={600}>{money(p.salePrice)}</Typography>
            <Typography fontSize={12} color={p.stock > 0 ? 'text.secondary' : 'error.main'}>{stockText(p)}</Typography>
          </Box>
        </Box>
      )}
      renderInput={(params) => <TextField {...params} label={label} error={error} autoFocus={autoFocus} />}
    />
  );
}

export function PosCart({
  lines, products, tried, onChange, onRemove,
}: {
  lines: CartLine[];
  products: Map<string, PosProduct>;
  tried: boolean;
  onChange: (key: string, patch: Partial<CartLine>) => void;
  onRemove: (key: string) => void;
}): React.JSX.Element {
  const all = [...products.values()];
  /** Base units of a product on the whole bill, since one medicine may be on two lines. */
  const wanted = (id: string): number =>
    lines.reduce((sum, l) => sum + (l.medicineId === id ? (num(l.quantity) || 0) * l.size : 0), 0);
  const cell = { px: 0.75, py: 1, border: 0, verticalAlign: 'top' } as const;

  return (
    <TableContainer>
      <Table size="small" sx={{ minWidth: 640 }}>
        <TableHead>
          <TableRow>
            {['Item', 'Unit', 'Quantity', 'Price', 'Total', ''].map((h) => (
              <TableCell key={h} sx={{ px: 0.75, fontWeight: 700, whiteSpace: 'nowrap' }}>{h}</TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {lines.length === 0 && (
            <TableRow>
              <TableCell colSpan={6} sx={{ border: 0, py: 6, textAlign: 'center', color: 'text.secondary' }}>
                Search a medicine above, or open a prescription.
              </TableCell>
            </TableRow>
          )}
          {lines.map((l) => {
            const p = products.get(l.medicineId);
            const service = l.type === 'SERVICE';
            const price = service ? num(l.price) || 0 : linePrice(l, p);
            const quantity = num(l.quantity);
            const short = p && wanted(p.id) > p.stock;
            return (
              <TableRow key={l.key}>
                <TableCell sx={{ ...cell, minWidth: 230 }}>
                  {service ? (
                    <TextField
                      size="small" fullWidth label={l.labOrderId ? 'Lab test' : 'Service'} value={l.name}
                      disabled={Boolean(l.labOrderId)} error={tried && !l.name.trim()}
                      onChange={(e) => onChange(l.key, { name: e.target.value })}
                    />
                  ) : p ? (
                    <>
                      <Typography fontSize={14} fontWeight={600}>{p.name}</Typography>
                      <Typography fontSize={12} color={short ? 'warning.main' : 'text.secondary'} fontWeight={short ? 700 : 400}>
                        {short ? `Only ${stockText(p).toLowerCase()}`.replace('Only out of stock', 'Out of stock') : stockText(p)}
                        {p.nextExpiry && ` · Exp ${formatExpiry(p.nextExpiry)}`}
                        {p.rack && ` · Rack ${p.rack}`}
                      </Typography>
                      {p.salePrice <= 0 && <Typography fontSize={12} color="error.main">No sale price is set</Typography>}
                    </>
                  ) : (
                    <Stack spacing={1}>
                      <Typography fontSize={13} color="error.main">&quot;{l.name}&quot; is not in Products. Choose one, or remove the line.</Typography>
                      <ProductSearch
                        products={all} label="Give instead" error={tried}
                        onPick={(x) => onChange(l.key, { medicineId: x.id, name: x.name, size: 1 })}
                      />
                    </Stack>
                  )}
                  {l.note && <Typography fontSize={12} color="info.main">Doctor: {l.note}</Typography>}
                </TableCell>
                <TableCell sx={{ ...cell, width: 140 }}>
                  {p && p.packs.length > 0 ? (
                    <TextField select size="small" fullWidth value={l.size} onChange={(e) => onChange(l.key, { size: Number(e.target.value) })}>
                      {unitOptions(p.type, p.packs).map((u) => (
                        <MenuItem key={u.size} value={u.size}>{u.size > 1 ? `${u.unit} (${u.size})` : u.unit}</MenuItem>
                      ))}
                    </TextField>
                  ) : (
                    <Typography fontSize={13.5} sx={{ pt: 1 }}>{p ? baseUnitOf(p.type) : ''}</Typography>
                  )}
                </TableCell>
                <TableCell sx={{ ...cell, width: 95 }}>
                  <NumberField
                    value={l.quantity} disabled={Boolean(l.labOrderId)}
                    error={tried && !(Number.isInteger(quantity) && quantity > 0)}
                    onChange={(e) => onChange(l.key, { quantity: e.target.value })}
                  />
                </TableCell>
                <TableCell sx={{ ...cell, width: 130 }}>
                  {service ? (
                    <NumberField money value={l.price} error={tried && !(num(l.price) > 0)} onChange={(e) => onChange(l.key, { price: e.target.value })} />
                  ) : (
                    <Typography fontSize={13.5} sx={{ pt: 1 }}>{p ? money(price) : '—'}</Typography>
                  )}
                </TableCell>
                <TableCell sx={{ ...cell, whiteSpace: 'nowrap' }}>
                  <Typography fontSize={13.5} fontWeight={700} sx={{ pt: 1 }}>{money(roundMoney((quantity || 0) * price))}</Typography>
                </TableCell>
                <TableCell sx={{ ...cell, width: 44 }}>
                  <IconButton aria-label="Remove line" onClick={() => onRemove(l.key)}><DeleteOutlineIcon fontSize="small" /></IconButton>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
