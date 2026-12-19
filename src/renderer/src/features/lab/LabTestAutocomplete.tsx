import { Autocomplete, Box, TextField, Typography } from '@mui/material';
import { LAB_TEST_CATALOG, type LabTestDef } from './labTestCatalog';

/** Lower = better match; -1 = no match. Looks at the name and the short names (SGPT, Hb…). */
function matchRank(test: LabTestDef, query: string): number {
  const name = test.name.toLowerCase();
  if (name === query || test.aliases.includes(query)) return 0;
  if (name.startsWith(query)) return 1;
  const text = [name, ...test.aliases].join(' ');
  if (text.includes(query)) return 2;
  return query.split(/\s+/).every((word) => text.includes(word)) ? 3 : -1;
}

function filterTests(tests: LabTestDef[], input: string): LabTestDef[] {
  const query = input.trim().toLowerCase();
  if (!query) return tests;
  return tests
    .map((test) => ({ test, rank: matchRank(test, query) }))
    .filter((m) => m.rank >= 0)
    .sort((a, b) => a.rank - b.rank)
    .map((m) => m.test);
}

export function LabTestAutocomplete({
  value,
  onChange,
  disabled = false,
}: {
  value: LabTestDef | null;
  onChange: (test: LabTestDef | null) => void;
  disabled?: boolean;
}): React.JSX.Element {
  return (
    <Autocomplete
      fullWidth
      disabled={disabled}
      options={LAB_TEST_CATALOG}
      value={value}
      onChange={(_, test) => onChange(test)}
      getOptionLabel={(t) => t.name}
      getOptionKey={(t) => t.key}
      isOptionEqualToValue={(o, v) => o.key === v.key}
      // With a test already chosen, its name in the box is not a search.
      filterOptions={(tests, { inputValue }) => (inputValue === value?.name ? tests : filterTests(tests, inputValue))}
      noOptionsText="No test found"
      renderOption={({ key, ...props }, t) => (
        <Box component="li" key={key} {...props}>
          <Box sx={{ minWidth: 0 }}>
            <Typography fontSize={14} fontWeight={600} noWrap>
              {t.name}
            </Typography>
            <Typography fontSize={11.5} color="text.secondary" noWrap>
              {t.specimen}
            </Typography>
          </Box>
        </Box>
      )}
      renderInput={(params) => <TextField {...params} label="Test" placeholder={value ? '' : 'Search test by name, e.g. CBC, SGPT'} />}
    />
  );
}
