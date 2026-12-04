"""Refit a browser-sized ReLU MLP. python tools/train-surrogate.py (needs node and sklearn)."""
import json
from pathlib import Path
import subprocess
import tempfile

import numpy as np
from sklearn.neural_network import MLPRegressor
from sklearn.preprocessing import StandardScaler
from sklearn.linear_model import Ridge

site=Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as tmp:
    output=Path(tmp)/'scenarios.json'
    subprocess.run(['node',str(site/'tools/sample-scenarios.mjs'),str(output)],check=True)
    rows=json.loads(output.read_text())
X=np.array([r['x'] for r in rows])
y=np.array([r['y'] for r in rows])
seeds=np.array([r['seed'] for r in rows])
known=np.array([r['known'] for r in rows])
train=seeds<5500
scaler=StandardScaler().fit(X[train]); xs=scaler.transform(X)
ym=y[train].mean(); ys=y[train].std()
mlp=MLPRegressor(hidden_layer_sizes=(48,24),activation='relu',solver='adam',
                 learning_rate_init=.001,max_iter=350,random_state=28)
mlp.fit(xs[train],(y[train]-ym)/ys)
pred=mlp.predict(xs[~train])*ys+ym
baseline=Ridge(alpha=1.).fit(xs[train],y[train]).predict(xs[~train])
mae=lambda a,b:float(np.abs(a-b).mean())
targets=(y[~train]+known[~train]).reshape(-1,3); estimates=(np.maximum(0,pred)+known[~train]).reshape(-1,3)
selected=estimates.argmin(axis=1)
delta=targets[np.arange(len(selected)),selected]-targets.min(axis=1)
validation={'trainDays':len(set(seeds[train])),'testDays':len(set(seeds[~train])),'mae':mae(y[~train],pred),
            'baselineMae':mae(y[~train],baseline),'rmse':float(np.mean((y[~train]-pred)**2)**.5),
            'top1':float(np.mean(targets.argmin(axis=1)==selected)),
            'meanRegret':float(np.mean(delta)), 'errorP90':float(np.quantile(np.abs(y[~train]-pred),.9))}
model=dict(version=2,target="road CHF/EUP plus formula-priced hub and tariff",mean=scaler.mean_.tolist(),scale=scaler.scale_.tolist(),weights=[v.tolist() for v in mlp.coefs_],
           biases=[v.tolist() for v in mlp.intercepts_],yMean=ym,yScale=ys,validation=validation)
(site/'public/data/surrogate.json').write_text(json.dumps(model,separators=(',',':')))
print(validation)
