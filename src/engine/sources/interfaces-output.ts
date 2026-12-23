import { extractShape } from '../tools/shape';
import { ConversionError, type OutputDefinition } from './source-type';

const NOT_RECOGNISED = '// Could not recognise';

/** Shared by every type that can be turned into TypeScript interfaces. */
export const interfacesOutput: OutputDefinition = {
  id: 'interfaces',
  label: 'TypeScript interfaces',
  conversion: true,
  async run(text, options) {
    const shape = await extractShape(text, options);
    if (!shape || shape.startsWith(NOT_RECOGNISED))
      throw new ConversionError('No data or type declarations were found in the text.');
    return shape;
  },
};
