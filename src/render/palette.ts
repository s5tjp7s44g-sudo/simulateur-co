import { Label } from '../anatomy/labels';

/** Display colours per voxel label (sRGB hex). Not clinical data. */
export const LABEL_COLORS: Record<number, number> = {
  [Label.Cortical]: 0xe8dcc0,
  [Label.Cancellous]: 0xd9b99a,
  [Label.Enamel38]: 0xf4f6fb,
  [Label.Dentin38]: 0xead79c,
  [Label.Pulp38]: 0xc0504d,
  [Label.Pdl38]: 0xc98a7a,
  [Label.Follicle]: 0xd8a0a0,
  [Label.Tooth37]: 0xbcd0e6,
  [Label.Canal]: 0xf2c230,
  [Label.SoftTissue]: 0xd98a8f,
};
export const LINGUAL_NERVE_COLOR = 0xff9a2e;
