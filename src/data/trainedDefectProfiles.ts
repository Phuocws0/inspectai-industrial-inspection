import { TRAINED_DEFECT_CATEGORIES } from '../types/inspection';

export const TRAINED_DEFECT_LABELS: Record<typeof TRAINED_DEFECT_CATEGORIES[number], string> = {
  surface_inclusion: 'Surface inclusion',
  surface_patch: 'Surface patch',
  surface_pitting: 'Pitted surface',
  rolled_in_scale: 'Rolled-in scale',
  surface_scratch: 'Surface scratch',
  missing_component: 'Missing component',
  extra_component: 'Extra component',
  wrong_component: 'Wrong component',
  incorrect_assembly: 'Incorrect assembly',
  structural_damage: 'Visible structural damage',
  connector_damage: 'Visible connector or cable damage',
  surface_contamination: 'Surface contamination',
};

export const VISUAL_REVIEW_ACTION = 'Verify the visible finding against the applicable inspection specification and record the QC disposition.';
export const VISUAL_CAUSE_UNVERIFIED = 'Root cause requires investigation and inspector confirmation.';
