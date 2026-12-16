export type OutputActivation = 'tanh' | 'linear';

/**
 * Deterministic-capable PRNG (Mulberry32) so tests and resets are reproducible if seeded.
 */
export class Rng {
  private state: number;

  constructor(seed = 1337) {
    this.state = seed >>> 0;
  }

  next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  gaussian(): number {
    const u1 = Math.max(1e-7, this.next());
    const u2 = this.next();
    return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
  }
}

interface LayerBuffers {
  inDim: number;
  outDim: number;
  isOutput: boolean;
  activation: OutputActivation;
  weights: Float32Array;
  biases: Float32Array;
  gradW: Float32Array;
  gradB: Float32Array;
  adamMW: Float32Array;
  adamVW: Float32Array;
  adamMB: Float32Array;
  adamVB: Float32Array;
  // Batch scratch [maxBatch, outDim]
  act: Float32Array;
  delta: Float32Array;
}

/**
 * Pure TypeScript, zero-GC Multi-Layer Perceptron with Float32Array kernels,
 * batch forward/backward pass, input-gradient extraction, and Adam + global L2 grad clipping.
 */
export class MLP {
  readonly dims: number[];
  readonly maxBatch: number;
  readonly layers: LayerBuffers[];
  private adamStep = 0;
  private inputBatchScratch: Float32Array;
  private gradInputScratch: Float32Array;

  constructor(dims: number[], outputActivation: OutputActivation, maxBatch = 64, rng = new Rng(42), smallFinalInit = false) {
    this.dims = dims;
    this.maxBatch = maxBatch;
    this.layers = [];
    this.inputBatchScratch = new Float32Array(maxBatch * dims[0]);
    this.gradInputScratch = new Float32Array(maxBatch * dims[0]);

    for (let l = 0; l < dims.length - 1; l++) {
      const inDim = dims[l];
      const outDim = dims[l + 1];
      const isOutput = l === dims.length - 2;
      const activation: OutputActivation = isOutput ? outputActivation : 'tanh';

      const weights = new Float32Array(outDim * inDim);
      const biases = new Float32Array(outDim);

      if (isOutput && smallFinalInit) {
        // Small [-3e-3, 3e-3] final-layer init prevents initial tanh saturation
        for (let i = 0; i < weights.length; i++) {
          weights[i] = (rng.next() * 2 - 1) * 3e-3;
        }
        for (let i = 0; i < biases.length; i++) {
          biases[i] = (rng.next() * 2 - 1) * 3e-3;
        }
      } else {
        // Xavier / Glorot uniform initialization suited for tanh
        const limit = Math.sqrt(6 / (inDim + outDim));
        for (let i = 0; i < weights.length; i++) {
          weights[i] = (rng.next() * 2 - 1) * limit;
        }
      }

      this.layers.push({
        inDim,
        outDim,
        isOutput,
        activation,
        weights,
        biases,
        gradW: new Float32Array(outDim * inDim),
        gradB: new Float32Array(outDim),
        adamMW: new Float32Array(outDim * inDim),
        adamVW: new Float32Array(outDim * inDim),
        adamMB: new Float32Array(outDim),
        adamVB: new Float32Array(outDim),
        act: new Float32Array(maxBatch * outDim),
        delta: new Float32Array(maxBatch * outDim),
      });
    }
  }

  /**
   * Single-sample forward pass (uses batch slot 0). Returns view of output activations.
   */
  forwardSingle(input: Float32Array | number[]): Float32Array {
    const inDim = this.dims[0];
    for (let i = 0; i < inDim; i++) {
      this.inputBatchScratch[i] = input[i];
    }
    this.forwardBatch(this.inputBatchScratch, 1);
    const last = this.layers[this.layers.length - 1];
    return last.act.subarray(0, last.outDim);
  }

  /**
   * Batched forward pass storing intermediate activations in `layer.act`.
   */
  forwardBatch(inputs: Float32Array, batchSize: number): Float32Array {
    const inDim0 = this.dims[0];
    if (inputs !== this.inputBatchScratch) {
      this.inputBatchScratch.set(inputs.subarray(0, batchSize * inDim0));
    }

    let prevAct = this.inputBatchScratch;
    let prevDim = inDim0;

    for (let l = 0; l < this.layers.length; l++) {
      const layer = this.layers[l];
      const { inDim, outDim, weights, biases, act, activation } = layer;

      for (let b = 0; b < batchSize; b++) {
        const inOffset = b * prevDim;
        const outOffset = b * outDim;
        for (let o = 0; o < outDim; o++) {
          let sum = biases[o];
          const wOffset = o * inDim;
          for (let i = 0; i < inDim; i++) {
            sum += weights[wOffset + i] * prevAct[inOffset + i];
          }
          act[outOffset + o] = activation === 'tanh' ? Math.tanh(sum) : sum;
        }
      }

      prevAct = act;
      prevDim = outDim;
    }

    return prevAct;
  }

  /**
   * Backpropagates output gradients `gradOut` [batchSize * outDim].
   * When `accumulateParamGrads` is true, updates `gradW` and `gradB`.
   * Returns `gradInput` [batchSize * dims[0]].
   */
  backwardBatch(gradOut: Float32Array, batchSize: number, accumulateParamGrads = true): Float32Array {
    const numLayers = this.layers.length;
    const lastLayer = this.layers[numLayers - 1];

    // Zero parameter gradients before backward pass
    if (accumulateParamGrads) {
      for (let l = 0; l < numLayers; l++) {
        this.layers[l].gradW.fill(0);
        this.layers[l].gradB.fill(0);
      }
    }

    // Seed top layer delta = gradOut * f'(z)
    for (let b = 0; b < batchSize; b++) {
      const off = b * lastLayer.outDim;
      for (let o = 0; o < lastLayer.outDim; o++) {
        const g = gradOut[off + o];
        if (lastLayer.activation === 'tanh') {
          const a = lastLayer.act[off + o];
          lastLayer.delta[off + o] = g * (1 - a * a);
        } else {
          lastLayer.delta[off + o] = g;
        }
      }
    }

    // Propagate backwards layer by layer
    for (let l = numLayers - 1; l >= 0; l--) {
      const layer = this.layers[l];
      const { inDim, outDim, weights, delta, gradW, gradB } = layer;
      const prevAct = l === 0 ? this.inputBatchScratch : this.layers[l - 1].act;
      const prevDelta = l === 0 ? this.gradInputScratch : this.layers[l - 1].delta;
      const prevLayer = l === 0 ? null : this.layers[l - 1];

      if (accumulateParamGrads) {
        for (let b = 0; b < batchSize; b++) {
          const dOff = b * outDim;
          const aOff = b * inDim;
          for (let o = 0; o < outDim; o++) {
            const d = delta[dOff + o];
            gradB[o] += d;
            const wOff = o * inDim;
            for (let i = 0; i < inDim; i++) {
              gradW[wOff + i] += d * prevAct[aOff + i];
            }
          }
        }
      }

      // Compute dL / d(prevAct) -> multiply by prevLayer derivative if hidden
      for (let b = 0; b < batchSize; b++) {
        const dOff = b * outDim;
        const pOff = b * inDim;
        for (let i = 0; i < inDim; i++) {
          let sum = 0;
          for (let o = 0; o < outDim; o++) {
            sum += delta[dOff + o] * weights[o * inDim + i];
          }
          if (prevLayer && prevLayer.activation === 'tanh') {
            const a = prevAct[pOff + i];
            prevDelta[pOff + i] = sum * (1 - a * a);
          } else {
            prevDelta[pOff + i] = sum;
          }
        }
      }
    }

    return this.gradInputScratch;
  }

  /**
   * Adam optimizer step with global L2 gradient norm clipping.
   */
  stepAdam(lr: number, clipNorm = 1.0): void {
    this.adamStep++;
    const b1 = 0.9;
    const b2 = 0.999;
    const eps = 1e-8;
    const bc1 = 1 - Math.pow(b1, this.adamStep);
    const bc2 = 1 - Math.pow(b2, this.adamStep);

    // Compute global L2 gradient norm
    let normSq = 0;
    for (let l = 0; l < this.layers.length; l++) {
      const { gradW, gradB } = this.layers[l];
      for (let i = 0; i < gradW.length; i++) normSq += gradW[i] * gradW[i];
      for (let i = 0; i < gradB.length; i++) normSq += gradB[i] * gradB[i];
    }
    const norm = Math.sqrt(normSq);
    const scale = norm > clipNorm ? clipNorm / norm : 1.0;

    for (let l = 0; l < this.layers.length; l++) {
      const layer = this.layers[l];
      const { weights, biases, gradW, gradB, adamMW, adamVW, adamMB, adamVB } = layer;

      for (let i = 0; i < weights.length; i++) {
        const g = gradW[i] * scale;
        const m = b1 * adamMW[i] + (1 - b1) * g;
        const v = b2 * adamVW[i] + (1 - b2) * g * g;
        adamMW[i] = m;
        adamVW[i] = v;
        const mHat = m / bc1;
        const vHat = v / bc2;
        weights[i] -= (lr * mHat) / (Math.sqrt(vHat) + eps);
      }

      for (let i = 0; i < biases.length; i++) {
        const g = gradB[i] * scale;
        const m = b1 * adamMB[i] + (1 - b1) * g;
        const v = b2 * adamVB[i] + (1 - b2) * g * g;
        adamMB[i] = m;
        adamVB[i] = v;
        const mHat = m / bc1;
        const vHat = v / bc2;
        biases[i] -= (lr * mHat) / (Math.sqrt(vHat) + eps);
      }
    }
  }

  /**
   * Copies all weights & biases from `source` into `this`.
   */
  copyFrom(source: MLP): void {
    for (let l = 0; l < this.layers.length; l++) {
      this.layers[l].weights.set(source.layers[l].weights);
      this.layers[l].biases.set(source.layers[l].biases);
    }
  }

  /**
   * Polyak target update: target = tau * online + (1 - tau) * target.
   */
  polyakUpdateFrom(online: MLP, tau: number): void {
    const oneMinusTau = 1 - tau;
    for (let l = 0; l < this.layers.length; l++) {
      const dstW = this.layers[l].weights;
      const srcW = online.layers[l].weights;
      for (let i = 0; i < dstW.length; i++) {
        dstW[i] = tau * srcW[i] + oneMinusTau * dstW[i];
      }

      const dstB = this.layers[l].biases;
      const srcB = online.layers[l].biases;
      for (let i = 0; i < dstB.length; i++) {
        dstB[i] = tau * srcB[i] + oneMinusTau * dstB[i];
      }
    }
  }
}
