import { lazyStream } from '@earendil-works/pi-ai';
import type { Context } from '@earendil-works/pi-ai';
import type { ModelCallOptions, ModelSet, PiModel } from './model-ref.ts';

export type ReleasedCall = { options?: ModelCallOptions; settled: () => void };
export type ReleaseCall = (
  model: PiModel,
  request: Context,
  options?: ModelCallOptions,
) => ReleasedCall;

export function createGatedModels<Models extends ModelSet>(
  models: Models,
  release: ReleaseCall,
): Models {
  return new Proxy(models, {
    get(target, key) {
      if (key !== 'streamSimple') {
        const value = Reflect.get(target, key, target);
        return typeof value === 'function' ? value.bind(target) : value;
      }
      return (model: PiModel, request: Context, options?: ModelCallOptions) =>
        lazyStream(model, async () => {
          const { options: released, settled } = release(model, request, options);
          try {
            const stream = target.streamSimple(model, request, released);
            void stream.result().then(settled, settled);
            return stream;
          } catch (error) {
            settled();
            throw error;
          }
        });
    },
  });
}
