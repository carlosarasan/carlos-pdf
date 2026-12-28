# Carlos PDF

Aplicativo Android para editar, anotar, assinar e organizar arquivos PDF com a caneta ou com o dedo.

## Funcionalidades

- Caneta com pressão, marcador, borracha, formas e notas
- Escrita mágica: reconhece a letra escrita à mão e troca por uma fonte legível
- Edição de textos do próprio PDF
- Assinaturas salvas, carimbos e imagens
- Girar, duplicar, mover, apagar e juntar páginas
- Tarja que remove o conteúdo coberto

## Tecnologias

- JavaScript, HTML e CSS
- Capacitor (Android)
- pdf.js e pdf-lib para ler e gravar PDFs
- Tesseract.js para reconhecer a escrita
- esbuild

## Como executar

É preciso ter Node.js, Android Studio e o SDK do Android.

```bash
npm install
node build.mjs
npx cap sync android
npx cap open android
```

O aplicativo pronto (`.apk`) está em **Releases**.

## Estrutura

| Pasta | Conteúdo |
|---|---|
| `src/` | Código do aplicativo |
| `tools/` | Conversão de fontes usada na montagem |
| `android/` | Projeto Android |

## Autor

Carlos Daniel Araújo Santos ([LinkedIn](https://www.linkedin.com/in/carlos-daniel-133740302/))
