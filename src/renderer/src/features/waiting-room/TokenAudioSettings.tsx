import React, { useEffect, useRef, useState } from 'react';
import {
  Alert, Box, Button, Chip, Divider, FormControlLabel, Paper, Radio, RadioGroup, Slider, Stack, Switch, TextField, Typography, alpha, useTheme,
} from '@mui/material';
import EditNoteOutlinedIcon from '@mui/icons-material/EditNoteOutlined';
import PlayCircleOutlineOutlinedIcon from '@mui/icons-material/PlayCircleOutlineOutlined';
import StopCircleOutlinedIcon from '@mui/icons-material/StopCircleOutlined';
import RestartAltOutlinedIcon from '@mui/icons-material/RestartAltOutlined';
import GraphicEqOutlinedIcon from '@mui/icons-material/GraphicEqOutlined';
import TranslateOutlinedIcon from '@mui/icons-material/TranslateOutlined';
import CampaignOutlinedIcon from '@mui/icons-material/CampaignOutlined';
import { showAppToast } from '@/components/AppToast';
import { SectionTitle, cardSx } from '@/features/settings/SettingsCard';
import {
  type AnnouncementConfig,
  type VoiceLanguage,
  type VoiceEngine,
  getAnnouncementConfig,
  saveAnnouncementConfig,
  buildAnnouncementDraft,
  previewAnnouncement,
  stopAnnouncement,
  DEFAULT_DRAFT_UR,
  DEFAULT_DRAFT_EN,
  DEFAULT_DRAFT_BILINGUAL,
} from '@/utils/audioAnnounce';

const ENGINES: { key: VoiceEngine; label: string; desc: string }[] = [
  { key: 'ai', label: 'AI voice', desc: 'Natural Urdu voice from Google. Needs internet.' },
  { key: 'system', label: 'Windows voice', desc: 'Works without internet.' },
];

const LANGUAGES: { key: VoiceLanguage; label: string; desc: string }[] = [
  { key: 'ur', label: 'Urdu (اردو)', desc: 'Only Urdu' },
  { key: 'en-pk', label: 'English (Pakistani accent)', desc: 'Says local names better' },
  { key: 'bilingual', label: 'Both (اردو + English)', desc: 'English first, then Urdu' },
  { key: 'en', label: 'English (standard)', desc: 'International accent' },
];

const TAGS = [
  { tag: '{token}', label: 'Token number' },
  { tag: '{patient}', label: 'Patient name' },
  { tag: '{destination}', label: 'Doctor or room' },
  { tag: '{doctor}', label: 'Doctor name' },
  { tag: '{room}', label: 'Room name' },
];

type DraftKey = 'draftUr' | 'draftEn' | 'draftBilingual';
const DEFAULTS: Record<DraftKey, string> = { draftUr: DEFAULT_DRAFT_UR, draftEn: DEFAULT_DRAFT_EN, draftBilingual: DEFAULT_DRAFT_BILINGUAL };

const draftKeyOf = (lang: VoiceLanguage): DraftKey => (lang === 'ur' ? 'draftUr' : lang === 'bilingual' ? 'draftBilingual' : 'draftEn');

/** What is wrong with the text, if anything. A wrong {name} would be read out as it is. */
function draftProblem(text: string): string {
  if (!text.trim()) return 'Write the announcement.';
  const wrong = (text.match(/\{[^{}]*\}?/g) ?? []).find((t) => !TAGS.some((x) => x.tag === t.toLowerCase()));
  return wrong ? `${wrong} is not known. Use the buttons above the text.` : '';
}

/** The Token Voice tab of the settings. Kept on this computer only. */
export function TokenAudioSettingsContent({ onUnsaved }: { onUnsaved?: (unsaved: boolean) => void }): React.JSX.Element {
  const theme = useTheme();
  const [saved, setSaved] = useState<AnnouncementConfig>(getAnnouncementConfig);
  const [config, setConfig] = useState<AnnouncementConfig>(saved);
  const [isPlayingTest, setIsPlayingTest] = useState(false);
  const playing = useRef(0);
  const draftRef = useRef<HTMLTextAreaElement>(null);

  const unsaved = (Object.keys(config) as (keyof AnnouncementConfig)[]).some((k) => config[k] !== saved[k]);
  useEffect(() => onUnsaved?.(unsaved), [unsaved, onUnsaved]);
  useEffect(() => () => {
    stopAnnouncement();
    onUnsaved?.(false);
  }, [onUnsaved]);

  const set = (patch: Partial<AnnouncementConfig>): void => setConfig((p) => ({ ...p, ...patch }));
  const draftKey = draftKeyOf(config.language);
  const draft = config[draftKey];
  const problem = draftProblem(draft);
  // The AI voice refuses more than 200 letters, and the call then goes to the Windows voice.
  const spoken = buildAnnouncementDraft({ tokenNumber: 100, patientName: 'Muhammad Abdullah Khan', doctorName: 'Muhammad Abdullah Khan' }, config).text;
  const tooLong = config.engine === 'ai' && spoken.length > 200;
  const rtl = config.language === 'ur' || config.language === 'bilingual';

  /** Where the cursor is, or at the end if the text was not clicked yet. */
  const insertTag = (tag: string): void => {
    const el = draftRef.current;
    const at = el?.selectionStart ?? draft.length;
    const before = draft.slice(0, at);
    const after = draft.slice(el?.selectionEnd ?? at);
    const start = before && !/\s$/.test(before) ? `${before} ${tag}` : before + tag;
    set({ [draftKey]: after && !/^[\s.,،۔]/.test(after) ? `${start} ${after}` : start + after });
    setTimeout(() => {
      el?.focus();
      el?.setSelectionRange(start.length, start.length);
    });
  };

  const handleTestAudio = async (): Promise<void> => {
    playing.current += 1;
    const run = playing.current;
    stopAnnouncement();
    if (isPlayingTest) {
      setIsPlayingTest(false);
      return;
    }
    setIsPlayingTest(true);
    try {
      await previewAnnouncement(config);
    } catch {
      showAppToast({ type: 'error', message: 'Could not play the voice.' });
    } finally {
      if (run === playing.current) setIsPlayingTest(false);
    }
  };

  const handleSave = (): void => {
    const next = saveAnnouncementConfig(config);
    setSaved(next);
    setConfig(next);
    showAppToast({ type: 'success', message: 'Voice settings saved' });
  };

  const choiceSx = (selected: boolean) => ({
    flex: 1,
    minWidth: 0,
    borderRadius: 1,
    border: '1px solid',
    borderColor: selected ? 'primary.main' : 'divider',
    bgcolor: selected ? alpha(theme.palette.primary.main, 0.1) : 'transparent',
    '&:hover': { bgcolor: alpha(theme.palette.primary.main, selected ? 0.1 : 0.05) },
  });

  return (
    <Stack spacing={2.5}>
      <Paper elevation={0} sx={cardSx}>
        <SectionTitle icon={<CampaignOutlinedIcon />} title="Voice calls" text="Kept on this computer only." />
        <Stack spacing={1} divider={<Divider />}>
          <FormControlLabel
            labelPlacement="start"
            sx={{ m: 0, justifyContent: 'space-between' }}
            control={<Switch checked={config.enabled} onChange={(e) => set({ enabled: e.target.checked })} />}
            label="Speak the token number and patient name"
          />
          <FormControlLabel
            labelPlacement="start"
            sx={{ m: 0, justifyContent: 'space-between' }}
            control={<Switch checked={config.chimeEnabled} onChange={(e) => set({ chimeEnabled: e.target.checked })} />}
            label="Ring a bell before the voice"
          />
        </Stack>
      </Paper>

      <Paper elevation={0} sx={cardSx}>
        <SectionTitle icon={<GraphicEqOutlinedIcon />} title="Voice" />
        <RadioGroup value={config.engine} onChange={(e) => set({ engine: e.target.value as VoiceEngine })}>
          <Box sx={{ display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, gap: 1.5 }}>
            {ENGINES.map((x) => (
              <FormControlLabel
                key={x.key}
                value={x.key}
                control={<Radio size="small" />}
                sx={{ ...choiceSx(config.engine === x.key), m: 0, py: 1, px: 1 }}
                label={
                  <Box>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Typography sx={{ fontSize: 14, fontWeight: 700 }}>{x.label}</Typography>
                      {x.key === 'ai' && <Chip label="Recommended" size="small" color="primary" variant="outlined" sx={{ height: 20, fontSize: 11, fontWeight: 700 }} />}
                    </Stack>
                    <Typography variant="caption" color="text.secondary">{x.desc}</Typography>
                  </Box>
                }
              />
            ))}
          </Box>
        </RadioGroup>
      </Paper>

      <Paper elevation={0} sx={cardSx}>
        <SectionTitle icon={<TranslateOutlinedIcon />} title="Language" />
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
          {LANGUAGES.map((x) => {
            const selected = config.language === x.key;
            return (
              <Button
                key={x.key}
                color="inherit"
                aria-pressed={selected}
                onClick={() => set({ language: x.key })}
                sx={{ ...choiceSx(selected), textTransform: 'none', justifyContent: 'flex-start', textAlign: 'left', py: 1, px: 2 }}
              >
                <Box>
                  <Typography sx={{ fontSize: 14, fontWeight: 700, color: selected ? 'primary.main' : 'text.primary' }}>{x.label}</Typography>
                  <Typography variant="caption" color="text.secondary" display="block">{x.desc}</Typography>
                </Box>
              </Button>
            );
          })}
        </Box>
      </Paper>

      <Paper elevation={0} sx={cardSx}>
        <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
          <SectionTitle icon={<EditNoteOutlinedIcon />} title="What the voice says" />
          <Button
            size="small"
            startIcon={<RestartAltOutlinedIcon />}
            disabled={draft === DEFAULTS[draftKey]}
            onClick={() => set({ [draftKey]: DEFAULTS[draftKey] })}
            sx={{ textTransform: 'none' }}
          >
            Reset
          </Button>
        </Stack>
        <Stack direction="row" spacing={0.8} flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
          {TAGS.map((x) => (
            <Chip key={x.tag} label={x.label} size="small" color="primary" variant="outlined" onClick={() => insertTag(x.tag)} sx={{ fontWeight: 600 }} />
          ))}
        </Stack>
        <TextField
          fullWidth
          multiline
          rows={3}
          value={draft}
          inputRef={draftRef}
          onChange={(e) => set({ [draftKey]: e.target.value })}
          placeholder="Write the announcement"
          error={Boolean(problem)}
          slotProps={{ htmlInput: { dir: rtl ? 'rtl' : 'ltr', 'aria-label': 'What the voice says' } }}
          sx={{ '& .MuiOutlinedInput-root': { fontSize: rtl ? 16 : 14, lineHeight: 1.8 } }}
        />
        {problem && <Alert severity="error" sx={{ mt: 1.5 }}>{problem}</Alert>}
        {!problem && tooLong && <Alert severity="warning" sx={{ mt: 1.5 }}>Too long for the AI voice. Make it shorter, or the Windows voice is used.</Alert>}
        <Box sx={{ mt: 2.5, px: 1 }}>
          <Typography variant="body2" color="text.secondary" fontWeight={600}>Speed: {config.rate.toFixed(2)}x</Typography>
          <Slider
            aria-label="Speed"
            value={config.rate}
            min={0.8}
            max={1.25}
            step={0.05}
            onChange={(_, val) => set({ rate: Number(val) })}
          />
        </Box>
      </Paper>

      <Stack direction="row" spacing={1.5} justifyContent="space-between" flexWrap="wrap" useFlexGap>
        <Button
          variant="outlined"
          onClick={() => void handleTestAudio()}
          disabled={!isPlayingTest && Boolean(problem)}
          startIcon={isPlayingTest ? <StopCircleOutlinedIcon /> : <PlayCircleOutlineOutlinedIcon />}
        >
          {isPlayingTest ? 'Stop' : 'Test voice'}
        </Button>
        <Button variant="contained" onClick={handleSave} disabled={!unsaved || Boolean(problem)}>
          Save Voice Settings
        </Button>
      </Stack>
    </Stack>
  );
}
