import { systemContext } from './context';
import { FleetError } from './exec';
import { buildProgram } from './program';

let code = 0;
try {
  await buildProgram(systemContext, (value) => {
    code = value;
  }).parseAsync(process.argv);
} catch (error) {
  if (error instanceof FleetError) {
    console.error(`fleet: ${error.message}`);
    code = 1;
  } else if (error && typeof error === 'object' && 'exitCode' in error) {
    code = Number((error as { exitCode: number }).exitCode);
  } else {
    throw error;
  }
}
process.exitCode = code;
