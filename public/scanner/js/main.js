// The one entry point (v1 failure #13): every other module only exports, nothing runs at import time.
import {main as batches} from './pages/batches.js';
import {main as newBatch} from './pages/new-batch.js';
import {main as batch} from './pages/batch.js';
import {main as finds} from './pages/finds.js';
import {main as signIn} from './pages/sign-in.js';

const PAGES = {'scanner-batches': batches, 'scanner-new': newBatch, 'scanner-batch': batch, 'scanner-finds': finds, 'scanner-sign-in': signIn};
PAGES[document.body.dataset.page]();
