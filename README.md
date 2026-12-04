# PrintHub

A print job queue for a campus print shop, built as an end-to-end DevOps
mini project: **CI/CD with GitHub Actions and Argo CD, deployment on
Kubernetes, and monitoring with Prometheus, Grafana and Alertmanager.**

Students send a print job from the submit page and get a job number with the
price and the expected wait. The shop screen shows what each printer is
printing, what is next and which jobs are ready for collection. The operator
console (protected by a PIN) starts the next job on a printer.

## How it fits together

```
git push --> GitHub Actions --> test --> build + smoke test --> push image to Docker Hub
                                                                   |
                                                                   v
                                      bot commits the new image tag into k8s/
                                                                   |
                                                                   v
                  Argo CD (inside the cluster) notices the change and syncs k8s/
                                                                   |
                                                                   v
   Kubernetes: printhub Deployment (3 pods) + Redis + student-traffic + nightly CronJob
                                                                   |
                                                                   v
          Prometheus scrapes /metrics --> Grafana dashboard + alert rules --> Alertmanager
```

## Repository layout

| Path | Contents |
| --- | --- |
| `app/` | Node.js 22 + Express app, tests, Dockerfile |
| `.github/workflows/ci-cd.yml` | Pipeline: test, build, smoke test, push, update manifests |
| `k8s/` | Kubernetes manifests deployed by Argo CD |
| `k8s/monitoring/` | ServiceMonitor, alert rules and Grafana dashboard |
| `argocd/application.yaml` | Argo CD Application that points at `k8s/` |
| `platform/monitoring-values.yaml` | Helm values for kube-prometheus-stack |
| `docker-compose.yml` | Local run with Redis on http://localhost:3100 |

## One-time cluster setup

```bash
# 3-node kind cluster (1 control plane + 2 workers)
kind create cluster --name printhub --config platform/kind-cluster.yaml

# Secrets are created by hand so they never appear in this public repository
kubectl create namespace printhub
kubectl -n printhub create secret generic printhub-secret --from-literal=OPERATOR_PIN=<pin>
kubectl create namespace monitoring
kubectl -n monitoring create secret generic grafana-admin \
  --from-literal=admin-user=admin --from-literal=admin-password=<password>

# Monitoring
helm repo add prometheus-community https://prometheus-community.github.io/helm-charts
helm install monitoring prometheus-community/kube-prometheus-stack -n monitoring -f platform/monitoring-values.yaml

# Argo CD
kubectl create namespace argocd
kubectl apply -n argocd --server-side -f https://raw.githubusercontent.com/argoproj/argo-cd/stable/manifests/install.yaml
kubectl apply -f argocd/application.yaml
```

The pipeline needs two repository secrets: `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN`.

## Opening the UIs

```bash
kubectl -n printhub port-forward svc/printhub 8090:80                                    # app: http://localhost:8090
kubectl -n monitoring port-forward svc/monitoring-grafana 3300:80                        # Grafana: http://localhost:3300
kubectl -n monitoring port-forward svc/monitoring-kube-prometheus-prometheus 9190:9090   # Prometheus: http://localhost:9190
kubectl -n monitoring port-forward svc/monitoring-kube-prometheus-alertmanager 9193:9093 # Alertmanager: http://localhost:9193
kubectl -n argocd port-forward svc/argocd-server 8180:80                                 # Argo CD: http://localhost:8180
```

## API

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/api/jobs` | send a print job (`title`, `pages`, `copies`, `color`) |
| GET | `/api/jobs/:id` | job status: queued, printing or ready |
| GET | `/api/board` | data for the shop screen |
| POST | `/api/operator/next` | needs `X-Operator-Pin`; printer starts its next job |
| GET | `/api/operator/queue` | needs `X-Operator-Pin` |
| POST | `/api/admin/cleanup` | needs `X-Operator-Pin`; used by the nightly CronJob |
| GET | `/health`, `/metrics` | probes and Prometheus |
