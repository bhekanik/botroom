import { env, InferenceSession as Session, Tensor, type TypedTensor } from 'onnxruntime-web';

export { env, Tensor };

type SpeechFrame = {
  input: TypedTensor<'float32'>;
  state: TypedTensor<'float32'>;
  sr: TypedTensor<'int64'>;
};

export const InferenceSession = {
  async create(model: ArrayBuffer) {
    const session = await Session.create(model);
    return {
      release: () => session.release(),
      run(frame: SpeechFrame) {
        if (!env.wasm.proxy) return session.run(frame);
        const { input, state, sr } = frame;
        return session.run({
          input,
          state: new Tensor('float32', state.data.slice(), state.dims),
          sr: new Tensor('int64', sr.data.slice(), sr.dims),
        });
      },
    };
  },
};
