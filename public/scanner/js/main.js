// The one entry point (v1 failure #13): every other module only exports, nothing runs at import time.
import {main} from './pages/batches.js';

main();
