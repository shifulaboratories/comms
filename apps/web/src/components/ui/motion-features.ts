// Split out so the bundler puts framer's animation features in their own
// chunk, fetched after first paint. `domMax` because the app uses shared
// `layoutId` pills (sidebar, list tabs, composer mode).
import { domMax } from 'framer-motion';

export default domMax;
