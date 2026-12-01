package com.vergiliusproject;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.yaml.snakeyaml.Yaml;
import org.yaml.snakeyaml.introspector.BeanAccess;

import com.vergiliusproject.api.TypeLoader;
import com.vergiliusproject.api.TypeTreeBuilder;
import com.vergiliusproject.dto.Root;
import com.vergiliusproject.entities.Os;
import com.vergiliusproject.entities.Tdata;
import com.vergiliusproject.entities.Ttype;
import com.vergiliusproject.repos.OsRepository;
import com.vergiliusproject.repos.TtypeRepository;

/**
 * One-time fixture exporter for the Project Dante TypeScript port. Emits the
 * golden corpus as per-case JSON fixtures, one way: Java -> fixtures -> the TS
 * implementation under test. NEVER the reverse. Not part of CI — the output
 * is committed.
 *
 * Layers:
 *  - synthetic-decoder: the raw data.yml corpus per case (input to vergilize)
 *  - flat-renderer: FieldBuilder's rendered C per case (the renderer target)
 */
@DataJpaTest
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
public class FixtureExporterTest {

    @Autowired
    private OsRepository osRepository;

    @Autowired
    private TtypeRepository typeRepository;

    private static String stripTags(String s) {
        return s.replaceAll("(<.+?>)", "");
    }

    @Test
    void exportFixtures() throws IOException {
        Path outRoot = Paths.get("..", "shared", "test", "fixtures");
        Files.createDirectories(outRoot.resolve("synthetic-decoder"));
        Files.createDirectories(outRoot.resolve("flat-renderer"));

        try (var stream = FixtureExporterTest.class.getResourceAsStream("/FieldBuilderTest/data.yml")) {
            Yaml yaml = new Yaml();
            yaml.setBeanAccess(BeanAccess.FIELD);
            Root root = yaml.loadAs(stream, Root.class);

            Os os = new Os();
            os.setFamilyName("TestFamily");
            os.setOsName("TestOS");
            os.setBuildnumber("0.0.0.9"); // distinct from the test suites' shared H2 context
            os.setArch("x64");
            os.setTimestamp(root.getTimestamp());

            var types = root.getTypes();
            types.forEach(type -> {
                type.setOpersys(os);
                if (type.getData() != null) {
                    type.getData().forEach(data -> data.setTtype(type));
                }
            });
            os.setTtypes(new HashSet<>(types));
            osRepository.save(os);

            List<Map<String, Object>> manifest = new ArrayList<>();

            // Every NAMED type in the corpus becomes a fixture case.
            for (Ttype type : types) {
                if (type.getName() == null || type.getName().isEmpty()) {
                    continue;
                }
                String caseName = type.getName();
                Map<String, Object> synthetic = new LinkedHashMap<>();
                synthetic.put("case", caseName);
                synthetic.put("typeName", type.getName());
                synthetic.put("typeIndex", type.getId());
                synthetic.put("kind", type.getKind().toString());
                synthetic.put("sizeof", type.getSizeof());
                synthetic.put("isConst", type.isIsConst());
                synthetic.put("isVolatile", type.isIsVolatile());
                List<Map<String, Object>> dataRows = new ArrayList<>();
                if (type.getData() != null) {
                    for (Tdata d : Sorter.sortByOrdinal(type.getData())) {
                        Map<String, Object> row = new LinkedHashMap<>();
                        row.put("name", d.getName());
                        row.put("id", d.getId());
                        row.put("offset", d.getOffset());
                        row.put("ordinal", d.getOrdinal());
                        dataRows.add(row);
                    }
                }
                synthetic.put("data", dataRows);
                writeJson(outRoot.resolve("synthetic-decoder"), caseName, synthetic);

                // flat-renderer: the golden C output, HTML-stripped
                var found = typeRepository.findByNameAndOpersys(caseName, os);
                if (!found.isEmpty()) {
                    String rendered = FieldBuilder
                            .recursionProcessing(typeRepository, found.getFirst(), 0, 0, null, os)
                            .toString();
                    Map<String, Object> flat = new LinkedHashMap<>();
                    flat.put("case", caseName);
                    flat.put("cSource", stripTags(rendered));
                    writeJson(outRoot.resolve("flat-renderer"), caseName, flat);
                }

                manifest.add(Map.of(
                        "case", caseName,
                        "layers", List.of("synthetic-decoder", "flat-renderer")));
            }

            Files.writeString(outRoot.resolve("MANIFEST.json"),
                    toPrettyJson(manifest));
        }
    }

    private static void writeJson(Path dir, String caseName, Map<String, Object> value) throws IOException {
        Files.writeString(dir.resolve(caseName + ".json"), toPrettyJson(value));
    }

    private static String toPrettyJson(Object value) throws IOException {
        return new com.fasterxml.jackson.databind.ObjectMapper()
                .writerWithDefaultPrettyPrinter()
                .writeValueAsString(value) + "\n";
    }
}
