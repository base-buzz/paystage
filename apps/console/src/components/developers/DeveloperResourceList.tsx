import {
  DEVELOPER_RESOURCES,
  RESOURCE_CATEGORY_LABELS,
  type DeveloperResource,
} from "@/lib/developer-resources";
import { CopyBlock } from "@/components/developers/CopyBlock";

function methodLabel(method: DeveloperResource["method"]): string {
  return method === "ALL" ? "GET/POST/DELETE" : method;
}

/** Every resource we serve, in one list: method, path, price, free allowance and a copy-paste curl. */
export function DeveloperResourceList({
  resources = DEVELOPER_RESOURCES,
}: {
  resources?: DeveloperResource[];
}) {
  return (
    <ol className="dev-resource-list" aria-label="Every PayStage resource">
      {resources.map((resource) => {
        const free = resource.price.startsWith("Free");
        return (
          <li key={`${resource.method} ${resource.host}${resource.path} ${resource.id}`}>
            <article className="dev-resource" data-resource={resource.id}>
              <div className="dev-resource-head">
                <span className="dev-method">{methodLabel(resource.method)}</span>
                <code className="dev-path">{resource.path}</code>
                <span className="dev-host">{resource.host}</span>
                <span className="dev-status" data-category={resource.category}>
                  {RESOURCE_CATEGORY_LABELS[resource.category]}
                </span>
              </div>
              <h2 className="dev-resource-title">{resource.title}</h2>
              <p className="dev-resource-desc">{resource.description}</p>
              <dl className="dev-meta">
                <div>
                  <dt>Price</dt>
                  <dd className={free ? "dev-price dev-price-free" : "dev-price"}>{resource.price}</dd>
                </div>
                <div>
                  <dt>Free allowance</dt>
                  <dd>{resource.freeAllowance}</dd>
                </div>
                <div>
                  <dt>URL</dt>
                  <dd>
                    <code className="dev-mono">{resource.url}</code>
                  </dd>
                </div>
              </dl>
              <CopyBlock text={resource.curl} label="curl" />
            </article>
          </li>
        );
      })}
    </ol>
  );
}
