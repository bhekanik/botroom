import { Disclosure } from '@/forms';
import { KeyHelp } from './KeyHelp';

const OLLAMA_DOWNLOAD = 'https://ollama.com/download';

export function OllamaSetupHelp() {
  return (
    <Disclosure summary="How to set up Ollama">
      <KeyHelp
        url={OLLAMA_DOWNLOAD}
        linkLabel="Download Ollama"
        steps={[
          'Install Ollama on the computer that will run the models, then pull one: ollama pull qwen3:8b.',
          <>
            To reach it from another machine, make it listen on the network. macOS:{' '}
            <code className="font-mono text-xs select-all">
              launchctl setenv OLLAMA_HOST "0.0.0.0:11434"
            </code>
            , then restart Ollama. Linux:{' '}
            <code className="font-mono text-xs">systemctl edit ollama.service</code>, add{' '}
            <code className="font-mono text-xs select-all">
              Environment="OLLAMA_HOST=0.0.0.0:11434"
            </code>
            , then reload and restart.
          </>,
          <>
            Ollama’s default context window is 4096 tokens. To raise it, set{' '}
            <code className="font-mono text-xs select-all">OLLAMA_CONTEXT_LENGTH=8192</code> (or
            more) the same way.
          </>,
          'Enter the computer’s address above.',
        ]}
        cost="Free. You pay only for the computer’s electricity."
      />
    </Disclosure>
  );
}
