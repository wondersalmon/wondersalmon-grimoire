import type { Feature } from '../shared/featureRunner';
import { startTongues } from './speech';

export const tongues: Feature = { key: 'tongues', start: startTongues };
